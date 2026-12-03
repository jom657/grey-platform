// LSA fetcher (analytics store design §4.5): the Local Services leads created in
// the window (in the Ads account's time zone) and their conversations, read with
// GAQL through the same Ads search as the Ads fetcher. Runs on the client's
// GOOGLE_ADS source (an LSA customer is a Google Ads customer).
//
// - analytics_fact.lsa_lead: one row per lead, on its local creation day;
//   consumer name/phone/email are the personal fields (§7, nulled at 25 months).
// - analytics_fact.lsa_lead_message: the leads' conversations, on the lead's day.
// - analytics_agg.lsa_day: lead counts from the full lead list (leads are not
//   capped, so this is the source's own count) and the Local Services campaigns'
//   cost per day.
// A window is one leads query, one conversations query per 100 leads and one
// cost query (Phase C review C-1).
import { buildConversationsQuery, parseConversationRow, parseLeadRow } from "@/lib/lsa/ads-api";
import { zonedNaiveToUtc } from "@/lib/lsa/tz";
import type { FactRow } from "../load";
import { dateFilter, rowDay } from "./ads";
import { adsSearch } from "./ads-http";
import { FetchSession } from "./session";
import { UnexpectedShapeError, addDays, int64, sumInt64, windowDays, type FetchDayResult, type FetchLogin, type SourceRow } from "./types";

const CONVERSATION_CHUNK = 100;

export function leadsQuery(from: string, to: string = from): string {
  // creation_date_time is the account's wall clock; a bare date bound means
  // midnight, so the window is [from 00:00:00, the day after `to` 00:00:00).
  return [
    "SELECT local_services_lead.resource_name, local_services_lead.id, local_services_lead.lead_type,",
    "  local_services_lead.lead_status, local_services_lead.category_id, local_services_lead.service_id,",
    "  local_services_lead.creation_date_time, local_services_lead.lead_charged,",
    "  local_services_lead.contact_details",
    "FROM local_services_lead",
    `WHERE local_services_lead.creation_date_time >= '${from} 00:00:00'`,
    `  AND local_services_lead.creation_date_time < '${addDays(to, 1)} 00:00:00'`,
  ].join("\n");
}

/** Conversations of several leads in one query (one call per 100 leads, not one per lead). */
export function conversationsQuery(leadResources: string[]): string {
  const one = buildConversationsQuery(leadResources[0] ?? "");
  const list = leadResources.map((r) => `'${r.replace(/'/g, "")}'`).join(", ");
  return one.replace(/WHERE local_services_lead_conversation\.lead = '[^']*'/, `WHERE local_services_lead_conversation.lead IN (${list})`);
}

export function costQuery(from: string, to: string = from): string {
  return [
    "SELECT campaign.id, segments.date, metrics.cost_micros",
    "FROM campaign",
    `WHERE campaign.advertising_channel_type = 'LOCAL_SERVICES' AND ${dateFilter(from, to)}`,
  ].join("\n");
}

type RawMessage = { localServicesLeadConversation?: { messageDetails?: { attachmentUrls?: string[] } } };

/** The local day of an account wall-clock timestamp ("2026-11-30 14:03:22"). */
function wallDay(createdAt: string): string {
  const d = createdAt.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new UnexpectedShapeError("LSA", `creation_date_time ${createdAt.slice(0, 30)}`);
  return d;
}

export async function fetchWindow(source: SourceRow, from: string, to: string, login: FetchLogin): Promise<FetchDayResult> {
  const days = windowDays(from, to);
  if (source.kind !== "GOOGLE_ADS") throw new Error(`lsa fetcher got a ${source.kind} source`);
  const session = new FetchSession(source, login);
  const customerId = source.externalId;
  let tz = source.timeZone;
  if (!tz) {
    const r = (await adsSearch(session, customerId, "SELECT customer.time_zone FROM customer")) as { customer?: { timeZone?: string } }[];
    tz = r[0]?.customer?.timeZone ?? null;
  }

  const leadResults = await adsSearch(session, customerId, leadsQuery(from, to));
  const parsed = leadResults.map(parseLeadRow);
  const leads = parsed.filter((l) => l.googleLeadId && l.createdAt);
  // A lead with no id can't be keyed, and one with no creation time can't be
  // given a day: counted and logged, never silently dropped (Phase C re-review).
  const unusable = parsed.length - leads.length;
  if (unusable > 0) {
    console.warn(
      `[analytics-fetch] lsa: ${unusable} lead(s) without an id or creation time skipped (source ${source.sourceId}, ${from}..${to})`,
    );
  }
  const contacts = leadResults.map(
    (r) => (r as { localServicesLead?: { id?: string; contactDetails?: { email?: string } } }).localServicesLead,
  );
  const emailOf = new Map(contacts.map((c) => [String(c?.id ?? ""), c?.contactDetails?.email?.trim() || null]));

  const rows: FactRow[] = [];
  const dayOfLead = new Map<string, string>();
  for (const l of leads) {
    if (dayOfLead.has(l.googleLeadId)) continue;
    const day = wallDay(l.createdAt!);
    if (!days.includes(day)) continue;
    dayOfLead.set(l.googleLeadId, day);
    rows.push({
      day,
      lead_id: l.googleLeadId,
      created_at: (zonedNaiveToUtc(l.createdAt!, tz) ?? new Date(`${day}T00:00:00Z`)).toISOString(),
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

  const leadIdByResource = new Map(leads.filter((l) => dayOfLead.has(l.googleLeadId)).map((l) => [l.resourceName, l.googleLeadId]));
  const messages: FactRow[] = [];
  const resources = [...leadIdByResource.keys()].filter(Boolean);
  for (let i = 0; i < resources.length; i += CONVERSATION_CHUNK) {
    const chunk = resources.slice(i, i + CONVERSATION_CHUNK);
    const results = await adsSearch(session, customerId, conversationsQuery(chunk));
    for (const raw of results) {
      const c = parseConversationRow(raw);
      const leadId = leadIdByResource.get(c.leadResourceName);
      if (!leadId || !c.googleConversationId || !c.eventAt) continue;
      const day = dayOfLead.get(leadId)!;
      messages.push({
        day,
        lead_id: leadId,
        message_id: c.googleConversationId,
        sent_at: (zonedNaiveToUtc(c.eventAt, tz) ?? new Date(`${day}T00:00:00Z`)).toISOString(),
        direction: c.participantType || null,
        body: c.text,
        // Optional by nature: a message without attachments omits the field.
        attachment_urls: (raw as RawMessage).localServicesLeadConversation?.messageDetails?.attachmentUrls ?? [],
      });
    }
  }

  const cost = (await adsSearch(session, customerId, costQuery(from, to))) as { segments?: { date?: string }; metrics?: { costMicros?: string } }[];
  const costByDay = new Map<string, string[]>();
  for (const c of cost) {
    const d = rowDay(c, days);
    costByDay.set(d, [...(costByDay.get(d) ?? []), int64(c.metrics?.costMicros)]);
  }
  const totals = days.map((day) => {
    const dayRows = rows.filter((r) => r.day === day);
    return {
      day,
      leads: dayRows.length,
      charged_leads: dayRows.filter((r) => r.charged).length,
      phone_leads: dayRows.filter((r) => r.lead_type === "PHONE_CALL").length,
      message_leads: dayRows.filter((r) => r.lead_type === "MESSAGE").length,
      cost_micros: sumInt64(costByDay.get(day) ?? []),
    };
  });

  return {
    table: "lsa_lead",
    rows,
    totals,
    flags: {},
    also: [{ table: "lsa_lead_message", rows: dedupeMessages(messages), totals: [] }],
  };
}

export function fetchDay(source: SourceRow, day: string, login: FetchLogin): Promise<FetchDayResult> {
  return fetchWindow(source, day, day, login);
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
