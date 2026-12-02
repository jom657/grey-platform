// LSA fetcher (analytics store design §4.5): the Local Services leads created on
// the day (in the Ads account's time zone) and their conversations, read with
// GAQL through the same Ads search as the Ads fetcher. Runs on the client's
// GOOGLE_ADS source (an LSA customer is a Google Ads customer).
//
// - analytics_fact.lsa_lead: one row per lead; consumer name/phone/email are the
//   personal fields (§7, nulled at 25 months).
// - analytics_fact.lsa_lead_message: the leads' conversations, on the lead's day.
// - analytics_agg.lsa_day: lead counts from the full lead list (leads are not
//   capped, so this is the source's own count) and the Local Services campaigns'
//   cost for the day.
import { buildConversationsQuery, parseConversationRow, parseLeadRow } from "@/lib/lsa/ads-api";
import { zonedNaiveToUtc } from "@/lib/lsa/tz";
import type { FactRow } from "../load";
import { adsSearch } from "./ads-http";
import { FetchSession } from "./session";
import { addDays, assertDay, int64, sumInt64, type FetchDayResult, type FetchLogin, type SourceRow } from "./types";

const CONVERSATION_CHUNK = 100;

export function leadsQuery(day: string): string {
  // creation_date_time is the account's wall clock; a bare date bound means
  // midnight, so the day is [day 00:00:00, next day 00:00:00).
  return [
    "SELECT local_services_lead.resource_name, local_services_lead.id, local_services_lead.lead_type,",
    "  local_services_lead.lead_status, local_services_lead.category_id, local_services_lead.service_id,",
    "  local_services_lead.creation_date_time, local_services_lead.lead_charged,",
    "  local_services_lead.contact_details",
    "FROM local_services_lead",
    `WHERE local_services_lead.creation_date_time >= '${day} 00:00:00'`,
    `  AND local_services_lead.creation_date_time < '${addDays(day, 1)} 00:00:00'`,
  ].join("\n");
}

/** Conversations of several leads in one query (one call per 100 leads, not one per lead). */
export function conversationsQuery(leadResources: string[]): string {
  const one = buildConversationsQuery(leadResources[0] ?? "");
  const list = leadResources.map((r) => `'${r.replace(/'/g, "")}'`).join(", ");
  return one.replace(/WHERE local_services_lead_conversation\.lead = '[^']*'/, `WHERE local_services_lead_conversation.lead IN (${list})`);
}

export function costQuery(day: string): string {
  return [
    "SELECT campaign.id, metrics.cost_micros",
    "FROM campaign",
    `WHERE campaign.advertising_channel_type = 'LOCAL_SERVICES' AND segments.date = '${day}'`,
  ].join("\n");
}

type RawMessage = { localServicesLeadConversation?: { messageDetails?: { attachmentUrls?: string[] } } };

export async function fetchDay(source: SourceRow, day: string, login: FetchLogin): Promise<FetchDayResult> {
  assertDay(day);
  if (source.kind !== "GOOGLE_ADS") throw new Error(`lsa fetcher got a ${source.kind} source`);
  const session = new FetchSession(source, login);
  const customerId = source.externalId;
  let tz = source.timeZone;
  if (!tz) {
    const r = (await adsSearch(session, customerId, "SELECT customer.time_zone FROM customer")) as { customer?: { timeZone?: string } }[];
    tz = r[0]?.customer?.timeZone ?? null;
  }

  const leadResults = await adsSearch(session, customerId, leadsQuery(day));
  const leads = leadResults.map(parseLeadRow).filter((l) => l.googleLeadId && l.createdAt);
  const contacts = leadResults.map(
    (r) => (r as { localServicesLead?: { id?: string; contactDetails?: { email?: string } } }).localServicesLead,
  );
  const emailOf = new Map(contacts.map((c) => [String(c?.id ?? ""), c?.contactDetails?.email?.trim() || null]));

  const rows: FactRow[] = [];
  const seen = new Set<string>();
  for (const l of leads) {
    if (seen.has(l.googleLeadId)) continue;
    seen.add(l.googleLeadId);
    rows.push({
      day,
      lead_id: l.googleLeadId,
      created_at: (zonedNaiveToUtc(l.createdAt, tz) ?? new Date(`${day}T00:00:00Z`)).toISOString(),
      lead_type: l.leadType || null,
      lead_status: l.leadStatus || null,
      category: l.categoryId,
      service: l.serviceId,
      charged: l.leadCharged === true,
      consumer_name: l.contactName,
      consumer_phone: l.phone,
      consumer_email: emailOf.get(l.googleLeadId) ?? null,
    });
  }

  const leadIdByResource = new Map(leads.map((l) => [l.resourceName, l.googleLeadId]));
  const messages: FactRow[] = [];
  const resources = [...leadIdByResource.keys()].filter(Boolean);
  for (let i = 0; i < resources.length; i += CONVERSATION_CHUNK) {
    const chunk = resources.slice(i, i + CONVERSATION_CHUNK);
    const results = await adsSearch(session, customerId, conversationsQuery(chunk));
    for (const raw of results) {
      const c = parseConversationRow(raw);
      const leadId = leadIdByResource.get(c.leadResourceName);
      if (!leadId || !c.googleConversationId || !c.eventAt) continue;
      messages.push({
        day,
        lead_id: leadId,
        message_id: c.googleConversationId,
        sent_at: (zonedNaiveToUtc(c.eventAt, tz) ?? new Date(`${day}T00:00:00Z`)).toISOString(),
        direction: c.participantType || null,
        body: c.text,
        attachment_urls: (raw as RawMessage).localServicesLeadConversation?.messageDetails?.attachmentUrls ?? [],
      });
    }
  }

  const cost = (await adsSearch(session, customerId, costQuery(day))) as { metrics?: { costMicros?: string } }[];
  const totals = [
    {
      day,
      leads: rows.length,
      charged_leads: rows.filter((r) => r.charged).length,
      phone_leads: rows.filter((r) => r.lead_type === "PHONE_CALL").length,
      message_leads: rows.filter((r) => r.lead_type === "MESSAGE").length,
      cost_micros: sumInt64(cost.map((c) => int64(c.metrics?.costMicros))),
    },
  ];

  return {
    table: "lsa_lead",
    rows,
    totals,
    flags: {},
    also: [{ table: "lsa_lead_message", rows: dedupeMessages(messages), totals: [] }],
  };
}

function dedupeMessages(rows: FactRow[]): FactRow[] {
  const seen = new Set<string>();
  return rows.filter((r) => {
    const k = `${r.lead_id}\u0000${r.message_id}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
