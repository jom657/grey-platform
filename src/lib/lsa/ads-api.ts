import { getAccessToken, isLsaConfigured } from "./oauth";
import type { LeadRecord, ConversationEntry, LeadRating } from "./ads-types";

export const GADS_API_VERSION = "v22";
const BASE = `https://googleads.googleapis.com/${GADS_API_VERSION}`;

export function isAdsReplyConfigured(): boolean {
  return isLsaConfigured() && !!process.env.GOOGLE_ADS_DEVELOPER_TOKEN;
}

function mccId(): string {
  return (process.env.GOOGLE_LSA_MANAGER_CUSTOMER_ID ?? "").replace(/-/g, "");
}

async function adsHeaders(): Promise<Record<string, string>> {
  const token = await getAccessToken();
  return {
    Authorization: `Bearer ${token}`,
    "developer-token": process.env.GOOGLE_ADS_DEVELOPER_TOKEN ?? "",
    "login-customer-id": mccId(),
    "Content-Type": "application/json",
  };
}

export function leadResourceName(customerId: string, googleLeadId: string): string {
  return `customers/${customerId}/localServicesLeads/${googleLeadId}`;
}

export function buildLeadsQuery(days: number): string {
  const to = new Date();
  const from = new Date(to.getTime() - days * 86_400_000);
  const fmt = (d: Date) => d.toISOString().slice(0, 10); // YYYY-MM-DD
  return [
    "SELECT",
    "  local_services_lead.resource_name,",
    "  local_services_lead.id,",
    "  local_services_lead.lead_type,",
    "  local_services_lead.lead_status,",
    "  local_services_lead.category_id,",
    "  local_services_lead.service_id,",
    "  local_services_lead.creation_date_time",
    // NOTE: local_services_lead.contact_details.* is NOT selectable in the
    // Google Ads API v22 (UNRECOGNIZED_FIELD) — Google redacts consumer PII
    // (name/phone) from the reporting/Ads APIs. It's only visible in the LSA
    // app. So contactName/phone stay null; the conversation text is the
    // usable content.
    "FROM local_services_lead",
    `WHERE local_services_lead.creation_date_time BETWEEN '${fmt(from)}' AND '${fmt(to)}'`,
    "ORDER BY local_services_lead.creation_date_time DESC",
  ].join("\n");
}

export function buildConversationsQuery(leadResource: string): string {
  return [
    "SELECT",
    "  local_services_lead_conversation.id,",
    "  local_services_lead_conversation.lead,",
    "  local_services_lead_conversation.conversation_channel,",
    "  local_services_lead_conversation.participant_type,",
    "  local_services_lead_conversation.event_date_time,",
    "  local_services_lead_conversation.message_details.text",
    "FROM local_services_lead_conversation",
    // The FK to the parent lead is `.lead` in v22 (NOT `.local_services_lead`,
    // which is UNRECOGNIZED_FIELD and 400s the query).
    `WHERE local_services_lead_conversation.lead = '${leadResource}'`,
    "ORDER BY local_services_lead_conversation.event_date_time ASC",
  ].join("\n");
}

type RawLead = {
  resourceName?: string;
  id?: string;
  leadType?: string;
  leadStatus?: string;
  categoryId?: string;
  serviceId?: string;
  creationDateTime?: string;
};

export function parseLeadRow(row: unknown): LeadRecord {
  const l = ((row as { localServicesLead?: RawLead })?.localServicesLead ?? {}) as RawLead;
  return {
    googleLeadId: l.id ?? "",
    resourceName: l.resourceName ?? "",
    leadType: l.leadType ?? "",
    leadStatus: l.leadStatus ?? "",
    // Consumer PII is not exposed by the Ads API — see buildLeadsQuery note.
    contactName: null,
    phone: null,
    categoryId: l.categoryId ?? null,
    serviceId: l.serviceId ?? null,
    createdAt: l.creationDateTime ?? null,
  };
}

type RawConv = {
  id?: string;
  lead?: string;
  conversationChannel?: string;
  participantType?: string;
  eventDateTime?: string;
  messageDetails?: { text?: string };
};

export function parseConversationRow(row: unknown): ConversationEntry {
  const c = ((row as { localServicesLeadConversation?: RawConv })?.localServicesLeadConversation ??
    {}) as RawConv;
  return {
    googleConversationId: c.id ?? "",
    leadResourceName: c.lead ?? "",
    channel: c.conversationChannel ?? "",
    participantType: c.participantType ?? "",
    eventAt: c.eventDateTime ?? null,
    text: c.messageDetails?.text ?? null,
  };
}

async function adsSearch(customerId: string, query: string): Promise<unknown[]> {
  const res = await fetch(`${BASE}/customers/${customerId}/googleAds:search`, {
    method: "POST",
    headers: await adsHeaders(),
    body: JSON.stringify({ query }),
  });
  if (!res.ok) {
    const text = await res.text();
    console.error(`[lsa-ads] search ${res.status} cust=${customerId} :: ${text.slice(0, 300)}`);
    throw new Error(`Google Ads search ${res.status}: ${text.slice(0, 200)}`);
  }
  const json = (await res.json()) as { results?: unknown[] };
  return json.results ?? [];
}

export async function searchLeads(customerId: string, days = 7): Promise<LeadRecord[]> {
  const rows = await adsSearch(customerId, buildLeadsQuery(days));
  return rows.map(parseLeadRow);
}

export async function searchLeadConversations(
  customerId: string,
  leadResource: string
): Promise<ConversationEntry[]> {
  const rows = await adsSearch(customerId, buildConversationsQuery(leadResource));
  return rows.map(parseConversationRow);
}

export async function appendLeadConversation(
  customerId: string,
  leadResource: string,
  text: string
): Promise<void> {
  const res = await fetch(
    `${BASE}/customers/${customerId}/localServices:appendLeadConversation`,
    {
      method: "POST",
      headers: await adsHeaders(),
      body: JSON.stringify({ conversations: [{ localServicesLead: leadResource, text }] }),
    }
  );
  if (!res.ok) {
    const t = await res.text();
    console.error(`[lsa-ads] append ${res.status} :: ${t.slice(0, 300)}`);
    throw new Error(`appendLeadConversation ${res.status}: ${t.slice(0, 200)}`);
  }
}

export async function provideLeadFeedback(
  customerId: string,
  leadResource: string,
  rating: LeadRating,
  reasonComment?: string
): Promise<void> {
  // surveyAnswer / dissatisfied-reason enum values are docs-verified against
  // the LocalServicesLeadSurveyAnswerEnum.SurveyAnswer reference (v22): valid
  // values are VERY_SATISFIED, SATISFIED, NEUTRAL, DISSATISFIED,
  // VERY_DISSATISFIED. A live smoke test during pilot is still recommended.
  const body =
    rating === "GOOD"
      ? { resourceName: leadResource, surveyAnswer: "SATISFIED" }
      : {
          resourceName: leadResource,
          surveyAnswer: "DISSATISFIED",
          surveyDissatisfied: {
            surveyDissatisfiedReason: "OTHER_DISSATISFIED_REASON",
            otherReasonComment: reasonComment ?? "Not a valid lead",
          },
        };
  const res = await fetch(
    `${BASE}/customers/${customerId}/localServices:provideLeadFeedback`,
    { method: "POST", headers: await adsHeaders(), body: JSON.stringify(body) }
  );
  if (!res.ok) {
    const t = await res.text();
    console.error(`[lsa-ads] feedback ${res.status} :: ${t.slice(0, 300)}`);
    throw new Error(`provideLeadFeedback ${res.status}: ${t.slice(0, 200)}`);
  }
}
