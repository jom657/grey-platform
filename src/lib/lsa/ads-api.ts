import {
  agencyForLsaCustomer,
  agencyManagerId,
  dropAgencyGoogleToken,
  getAgencyGoogleToken,
} from "@/lib/agencies/google";
import { getAccessToken, isLsaConfigured } from "./oauth";
import type { LeadRecord, ConversationEntry, LeadRating } from "./ads-types";
import { assertOutboundAllowed } from "@/lib/platform/outbound";

// Google sunsets each Google Ads API version about a year after release; a
// retired version answers 400 UNSUPPORTED_VERSION. v22 was blocked 2026-10;
// v25 verified live (leads + conversations) 2026-10-30.
export const GADS_API_VERSION = "v25";
const BASE = `https://googleads.googleapis.com/${GADS_API_VERSION}`;

/** "<label> <status>: <ERROR_CODE> — <message>" from a GoogleAdsFailure body,
 *  so the UI shows Google's reason instead of a truncated JSON blob. */
export function adsErrorMessage(label: string, status: number, body: string): string {
  try {
    const json = JSON.parse(body) as {
      error?: {
        message?: string;
        details?: { errors?: { errorCode?: Record<string, string>; message?: string }[] }[];
      };
    };
    const first = json.error?.details?.flatMap((d) => d.errors ?? [])[0];
    if (first) {
      const code = first.errorCode ? Object.values(first.errorCode)[0] : undefined;
      return `${label} ${status}: ${[code, first.message].filter(Boolean).join(" — ")}`;
    }
    if (json.error?.message) return `${label} ${status}: ${json.error.message}`;
  } catch {
    // not JSON — fall through
  }
  return `${label} ${status}: ${body.slice(0, 200)}`;
}

export type AdsFailureInfo = {
  status: number;
  requestId: string | null;
  errorCode: string | null;
  message: string | null;
  /** Which limit fired, e.g. "Number of operations for basic access". */
  rateName: string | null;
  /** ACCOUNT | DEVELOPER | … */
  rateScope: string | null;
  retryDelay: string | null;
};

/**
 * The parts of a failed Google Ads call that tell us WHICH limit or rule fired:
 * the request id (what Google support asks for) and, for quota errors,
 * `quotaErrorDetails` (rateName / rateScope / retryDelay). adsErrorMessage keeps
 * only the short message for the UI; this is for the logs.
 */
export function adsFailureInfo(status: number, body: string, headers?: Headers): AdsFailureInfo {
  const info: AdsFailureInfo = {
    status,
    requestId: headers?.get("request-id") ?? null,
    errorCode: null,
    message: null,
    rateName: null,
    rateScope: null,
    retryDelay: null,
  };
  try {
    type Err = {
      errorCode?: Record<string, string>;
      message?: string;
      details?: { quotaErrorDetails?: { rateName?: string; rateScope?: string; retryDelay?: string } };
    };
    const json = JSON.parse(body) as {
      error?: { message?: string; details?: { requestId?: string; errors?: Err[] }[] };
    };
    const details = json.error?.details ?? [];
    info.requestId ??= details.find((d) => d.requestId)?.requestId ?? null;
    const first = details.flatMap((d) => d.errors ?? [])[0];
    info.errorCode = first?.errorCode ? Object.values(first.errorCode)[0] ?? null : null;
    info.message = first?.message ?? json.error?.message ?? null;
    const q = first?.details?.quotaErrorDetails;
    info.rateName = q?.rateName ?? null;
    info.rateScope = q?.rateScope ?? null;
    info.retryDelay = q?.retryDelay ?? null;
  } catch {
    info.message = body.slice(0, 200);
  }
  return info;
}

/** One searchable log line per failed Ads call: `[lsa-ads] <label> failed {json}`. */
function logAdsFailure(label: string, customerId: string, res: Response, body: string): void {
  console.error(
    `[lsa-ads] ${label} failed ${JSON.stringify({
      customerId: normCustomerId(customerId),
      ...adsFailureInfo(res.status, body, res.headers),
    })}`
  );
}

export function isAdsReplyConfigured(): boolean {
  return isLsaConfigured() && !!process.env.GOOGLE_ADS_DEVELOPER_TOKEN;
}

function mccId(): string {
  return (process.env.GOOGLE_LSA_MANAGER_CUSTOMER_ID ?? "").replace(/-/g, "");
}

/**
 * A white-label client's customer uses its agency's login and manager account,
 * which fail rather than falling back to ours.
 */
async function loginFor(customerId: string): Promise<{ token: string; managerId: string }> {
  const agencyId = await agencyForLsaCustomer(customerId);
  if (agencyId) {
    return {
      token: await getAgencyGoogleToken(agencyId, "GOOGLE_ADS"),
      managerId: await agencyManagerId(agencyId),
    };
  }
  return { token: await getAccessToken(), managerId: mccId() };
}

async function adsHeaders(customerId: string): Promise<Record<string, string>> {
  const { token, managerId } = await loginFor(customerId);
  return {
    Authorization: `Bearer ${token}`,
    "developer-token": process.env.GOOGLE_ADS_DEVELOPER_TOKEN ?? "",
    "login-customer-id": managerId,
    "Content-Type": "application/json",
  };
}

/**
 * Google Ads customer IDs must be digits only. The magnet `clients` table stores
 * some `lsa_customer_id` values WITH dashes (e.g. "439-351-0294"), which makes
 * the request URL malformed and 400s the API. Strip everything non-digit before
 * any call. (Stored ids keep their original form; only the URL is normalized.)
 */
/**
 * A Google Ads call for this customer. A cached agency token can die early, so a
 * 401 refreshes once; that notices a revoked grant and marks the connection broken.
 */
async function adsFetch(customerId: string, url: string, init: RequestInit): Promise<Response> {
  const paused = adsQuotaPausedUntil(customerId);
  if (paused) throw new AdsQuotaPausedError(paused);
  let res = await fetch(url, { ...init, headers: await adsHeaders(customerId) });
  if (res.status === 401) {
    const agencyId = await agencyForLsaCustomer(customerId);
    if (agencyId) {
      dropAgencyGoogleToken(agencyId, "GOOGLE_ADS");
      res = await fetch(url, { ...init, headers: await adsHeaders(customerId) });
    }
  }
  if (res.status === 429) await pauseOnQuotaError(customerId, url, res);
  return res;
}

/**
 * Quota pause. Google answers `429 RESOURCE_EXHAUSTED` with `quotaErrorDetails`
 * naming the limit — on 2026-11-19 it was "Number of operations for basic
 * access", scope DEVELOPER: the developer token's 15k/day Basic cap, a sliding
 * 24 h window shared by every app using the token. Rejected calls still count,
 * so polling through it keeps us locked out. So on that error we stop calling
 * until `retryDelay`: every Ads call for a DEVELOPER-scoped limit, just the one
 * account for an ACCOUNT-scoped one. In memory (single Railway instance); a
 * restart costs one more 429 to re-learn it.
 */
let globalPausedUntil = 0;
const accountPausedUntil = new Map<string, number>();

export class AdsQuotaPausedError extends Error {
  constructor(public readonly until: Date) {
    super(adsQuotaPausedMessage(until));
    this.name = "AdsQuotaPausedError";
  }
}

export function adsQuotaPausedMessage(until: Date, now = Date.now()): string {
  const mins = Math.max(1, Math.ceil((until.getTime() - now) / 60_000));
  const wait =
    mins >= 90 ? `about ${Math.round(mins / 60)} hours` : mins === 1 ? "about a minute" : `about ${mins} minutes`;
  return `Google Ads API limit reached for our developer token (Basic access daily operations). LSA calls resume in ${wait}.`;
}

/** When Ads calls are paused (for this account, or all), or null when allowed. */
export function adsQuotaPausedUntil(customerId?: string, now = Date.now()): Date | null {
  const acct = customerId ? accountPausedUntil.get(normCustomerId(customerId)) ?? 0 : 0;
  const until = Math.max(globalPausedUntil, acct);
  return until > now ? new Date(until) : null;
}

/** Test hook. */
export function resetAdsQuotaPause(): void {
  globalPausedUntil = 0;
  accountPausedUntil.clear();
}

/** Seconds from "Retry in N seconds" or a details `retryDelay: "Ns"`; null if absent. */
export function parseRetryAfterSeconds(body: string): number | null {
  const m = body.match(/Retry in (\d+) seconds/i) ?? body.match(/"retryDelay"\s*:\s*"(\d+)(?:\.\d+)?s"/);
  return m ? Number(m[1]) : null;
}

async function pauseOnQuotaError(customerId: string, url: string, res: Response): Promise<never> {
  const body = await res.text();
  const label = url.split("/").pop()?.split(":").pop() ?? "call";
  logAdsFailure(label, customerId, res, body);
  const info = adsFailureInfo(res.status, body, res.headers);
  const secs = parseRetryAfterSeconds(body) ?? 3600;
  const until = Date.now() + secs * 1000;
  if (info.rateScope === "ACCOUNT") accountPausedUntil.set(normCustomerId(customerId), until);
  else globalPausedUntil = until;
  throw new AdsQuotaPausedError(new Date(until));
}

export function normCustomerId(id: string): string {
  return (id ?? "").replace(/\D/g, "");
}

export function leadResourceName(customerId: string, googleLeadId: string): string {
  return `customers/${normCustomerId(customerId)}/localServicesLeads/${googleLeadId}`;
}

export function buildLeadsQuery(days: number): string {
  const now = new Date();
  const from = new Date(now.getTime() - days * 86_400_000);
  // Google reads `... AND 'YYYY-MM-DD'` as `<= that date 00:00:00`, so a bare
  // "today" upper bound drops every lead created after midnight today (LSA
  // auto-reply would then only see a lead the NEXT day). Use tomorrow's date so
  // the whole current day is in range. Widening is safe — upserts dedupe on id.
  const to = new Date(now.getTime() + 86_400_000);
  const fmt = (d: Date) => d.toISOString().slice(0, 10); // YYYY-MM-DD
  return [
    "SELECT",
    "  local_services_lead.resource_name,",
    "  local_services_lead.id,",
    "  local_services_lead.lead_type,",
    "  local_services_lead.lead_status,",
    "  local_services_lead.category_id,",
    "  local_services_lead.service_id,",
    "  local_services_lead.creation_date_time,",
    "  local_services_lead.lead_charged,",
    "  local_services_lead.credit_details.credit_state,",
    "  local_services_lead.note.description,",
    // Select the WHOLE contact_details object — the dotted subfields
    // (contact_details.phone_number, .consumer_name, .email) are NOT
    // individually selectable (UNRECOGNIZED_FIELD), but the parent message
    // returns what Google exposes. In practice phoneNumber is populated
    // (a callable number / Google forwarding line); consumerName/email may
    // be present on some leads (e.g. after booking).
    "  local_services_lead.contact_details",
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
    "  local_services_lead_conversation.message_details.text,",
    "  local_services_lead_conversation.phone_call_details.call_recording_url,",
    "  local_services_lead_conversation.phone_call_details.call_duration_millis",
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
  leadCharged?: boolean;
  creditDetails?: { creditState?: string };
  note?: { description?: string };
  contactDetails?: {
    consumerName?: string;
    phoneNumber?: string;
    email?: string;
  };
};

export function parseLeadRow(row: unknown): LeadRecord {
  const l = ((row as { localServicesLead?: RawLead })?.localServicesLead ?? {}) as RawLead;
  return {
    googleLeadId: l.id ?? "",
    resourceName: l.resourceName ?? "",
    leadType: l.leadType ?? "",
    leadStatus: l.leadStatus ?? "",
    // From the whole contact_details object (see buildLeadsQuery note).
    contactName: l.contactDetails?.consumerName?.trim() || null,
    phone: l.contactDetails?.phoneNumber?.trim() || null,
    categoryId: l.categoryId ?? null,
    serviceId: l.serviceId ?? null,
    createdAt: l.creationDateTime ?? null,
    leadCharged: typeof l.leadCharged === "boolean" ? l.leadCharged : null,
    creditState: l.creditDetails?.creditState ?? null,
    note: l.note?.description?.trim() || null,
  };
}

type RawConv = {
  id?: string;
  lead?: string;
  conversationChannel?: string;
  participantType?: string;
  eventDateTime?: string;
  messageDetails?: { text?: string };
  phoneCallDetails?: { callRecordingUrl?: string; callDurationMillis?: string | number };
};

export function parseConversationRow(row: unknown): ConversationEntry {
  const c = ((row as { localServicesLeadConversation?: RawConv })?.localServicesLeadConversation ??
    {}) as RawConv;
  const durRaw = c.phoneCallDetails?.callDurationMillis;
  const dur = durRaw == null ? null : Number(durRaw);
  return {
    googleConversationId: c.id ?? "",
    leadResourceName: c.lead ?? "",
    channel: c.conversationChannel ?? "",
    participantType: c.participantType ?? "",
    eventAt: c.eventDateTime ?? null,
    text: c.messageDetails?.text ?? null,
    callRecordingUrl: c.phoneCallDetails?.callRecordingUrl ?? null,
    callDurationMillis: dur != null && Number.isFinite(dur) ? dur : null,
  };
}

async function adsSearch(customerId: string, query: string): Promise<unknown[]> {
  const res = await adsFetch(customerId, `${BASE}/customers/${normCustomerId(customerId)}/googleAds:search`, {
    method: "POST",
    body: JSON.stringify({ query }),
  });
  if (!res.ok) {
    const text = await res.text();
    logAdsFailure("search", customerId, res, text);
    throw new Error(adsErrorMessage("Google Ads search", res.status, text));
  }
  const json = (await res.json()) as { results?: unknown[] };
  return json.results ?? [];
}

export async function searchLeads(customerId: string, days = 7): Promise<LeadRecord[]> {
  const rows = await adsSearch(customerId, buildLeadsQuery(days));
  return rows.map(parseLeadRow);
}

/**
 * The Ads account's IANA timezone (e.g. "America/New_York"). Google returns all
 * lead/conversation datetimes as naive wall-clock strings in THIS zone, so we
 * need it to anchor them correctly. Cached 24h per account. Returns null on
 * failure — callers then treat naive datetimes as UTC rather than dropping them.
 */
const tzCache = new Map<string, { tz: string; at: number }>();
const TZ_TTL_MS = 24 * 60 * 60_000;
export async function getAccountTimeZone(customerId: string): Promise<string | null> {
  const hit = tzCache.get(customerId);
  if (hit && Date.now() - hit.at < TZ_TTL_MS) return hit.tz;
  try {
    const rows = await adsSearch(customerId, "SELECT customer.time_zone FROM customer");
    const tz = (rows[0] as { customer?: { timeZone?: string } })?.customer?.timeZone ?? null;
    if (tz) tzCache.set(customerId, { tz, at: Date.now() });
    return tz;
  } catch (e) {
    console.error(
      `[lsa-ads] time_zone fetch failed cust=${customerId}:`,
      e instanceof Error ? e.message : e
    );
    return null;
  }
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
  assertOutboundAllowed("lsa", leadResource);
  const res = await adsFetch(customerId,
    `${BASE}/customers/${normCustomerId(customerId)}/localServices:appendLeadConversation`,
    {
      method: "POST",
      body: JSON.stringify({ conversations: [{ localServicesLead: leadResource, text }] }),
    }
  );
  if (!res.ok) {
    const t = await res.text();
    logAdsFailure("appendLeadConversation", customerId, res, t);
    throw new Error(adsErrorMessage("appendLeadConversation", res.status, t));
  }
}

/**
 * Download an LSA call recording. The recording URL
 * (ads.google.com/localservicesads/attachment/…) returns audio/mpeg when
 * authenticated with the account's OAuth bearer token. Verified live 2026-09-13.
 */
export async function downloadRecording(url: string, customerId: string): Promise<Buffer> {
  const { token } = await loginFor(customerId);
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) {
    throw new Error(`downloadRecording ${res.status}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

export async function provideLeadFeedback(
  customerId: string,
  leadResource: string,
  rating: LeadRating,
  reasonComment?: string
): Promise<{ alreadyRated: boolean }> {
  assertOutboundAllowed("lsa", leadResource);
  // surveyAnswer values: VERY_SATISFIED, SATISFIED, NEUTRAL, DISSATISFIED,
  // VERY_DISSATISFIED. Google requires the matching survey details for both
  // sides (a bare SATISFIED 400s with REQUIRED_FIELD_MISSING "Survey details is
  // required for SATISFIED survey answer"). We send the OTHER_* reason with the
  // AI rationale as the comment, which Google requires for OTHER_*.
  const body =
    rating === "GOOD"
      ? {
          resourceName: leadResource,
          surveyAnswer: "SATISFIED",
          surveySatisfied: {
            surveySatisfiedReason: "OTHER_SATISFIED_REASON",
            otherReasonComment: reasonComment?.trim() || "Valid lead",
          },
        }
      : {
          resourceName: leadResource,
          surveyAnswer: "DISSATISFIED",
          surveyDissatisfied: {
            surveyDissatisfiedReason: "OTHER_DISSATISFIED_REASON",
            otherReasonComment: reasonComment ?? "Not a valid lead",
          },
        };
  // The REST binding is on the lead resource itself
  // (`{resource_name=customers/*/localServicesLeads/*}:provideLeadFeedback`),
  // unlike appendLeadConversation which hangs off `customers/*/localServices`.
  // Posting to `customers/<id>/localServices:provideLeadFeedback` 404s with an
  // HTML page.
  const res = await adsFetch(customerId,
    `${BASE}/${leadResource}:provideLeadFeedback`,
    { method: "POST", body: JSON.stringify(body) }
  );
  if (!res.ok) {
    const t = await res.text();
    // Google takes one rating per lead. If it already has one (rated in the
    // LSA dashboard, or by an earlier submit), our job is done: treat it as
    // submitted so the proposal leaves the queue instead of failing forever.
    if (res.status === 400 && t.includes("RESOURCE_ALREADY_EXISTS")) {
      return { alreadyRated: true };
    }
    logAdsFailure("provideLeadFeedback", customerId, res, t);
    throw new Error(adsErrorMessage("provideLeadFeedback", res.status, t));
  }
  return { alreadyRated: false };
}
