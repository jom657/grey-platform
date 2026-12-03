// HighLevel fetcher (analytics store design §4.5): the location's form
// submissions and phone calls on the day, through the existing HighLevel client
// (src/lib/crm/client.ts, `crmFetch`: the location's own install, token refresh,
// Version header). Same endpoints as src/lib/crm/reconcile-{forms,calls}.ts,
// which write the magnet DB and are being removed; nothing here touches it.
//
// - analytics_fact.ghl_form + analytics_agg.forms_day: /forms/submissions for the
//   day's bounds in the location's time zone.
// - analytics_fact.ghl_call + analytics_agg.calls_day: call messages of the
//   conversations active since the day started (/conversations/search, then
//   each conversation's messages), kept when the call happened on the day.
// Nothing is capped by us, so the day totals count the full lists. HighLevel's
// own caps (pages) are noted in the C4 report.
import { crmFetch } from "@/lib/crm/client";
import type { FactRow } from "../load";
import { FetchSession } from "./session";
import { FetchHttpError, UnexpectedShapeError, addDays, assertDay, dayStartUtc, int, isGoogleLogin, localDay, type FetchDayResult, type FetchLogin, type SourceRow } from "./types";

const PAGE_LIMIT = 100;
const MAX_FORM_PAGES = 50;
const MAX_CONVERSATION_PAGES = 10;

export interface GhlSubmission {
  id?: string;
  formId?: string;
  name?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  createdAt?: string;
  source?: string;
  others?: Record<string, unknown>;
  formName?: string;
}

export interface GhlConversation {
  id?: string;
  contactName?: string;
  fullName?: string;
  phone?: string;
  lastMessageDate?: number | string;
}

export interface GhlMessage {
  id?: string;
  type?: number | string;
  messageType?: string;
  direction?: string;
  dateAdded?: string;
  callDuration?: number | string;
  callStatus?: string;
  contactName?: string;
  contactPhone?: string;
  meta?: { call?: { duration?: number | string; status?: string } };
}

const CALL_TYPES = new Set(["TYPE_CALL", "TYPE_PHONE_CALL", "TYPE_VOICEMAIL", "1"]);
const ANSWERED = new Set(["completed", "answered"]);

export function isCall(m: GhlMessage): boolean {
  if (m.callDuration != null || m.callStatus != null || m.meta?.call) return true;
  return CALL_TYPES.has(String(m.messageType ?? m.type ?? "").toUpperCase());
}

async function json<T>(session: FetchSession, path: string): Promise<T> {
  return session.call("ghl", async (l) => {
    if (isGoogleLogin(l) || l.kind !== "GHL") throw new Error("a HighLevel source needs the location's HighLevel install");
    const res = await crmFetch(l.locationId, path);
    if (!res.ok) throw new FetchHttpError(res.status, "HighLevel", await res.text().catch(() => ""));
    return (await res.json()) as T;
  });
}

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

export function parseForms(subs: GhlSubmission[], day: string, tz: string | null): FactRow[] {
  const seen = new Set<string>();
  const rows: FactRow[] = [];
  for (const s of subs) {
    if (!s.id || !s.createdAt || seen.has(s.id)) continue;
    if (localDay(s.createdAt, tz) !== day) continue;
    seen.add(s.id);
    const name = text(s.name) ?? text([s.firstName, s.lastName].filter(Boolean).join(" "));
    rows.push({
      day,
      submission_id: s.id,
      submitted_at: new Date(s.createdAt).toISOString(),
      form_name: text(s.formName) ?? text(s.formId),
      lead_source: text(s.source),
      contact_name: name,
      contact_email: text(s.email),
      contact_phone: text(s.phone),
      fields: s.others && typeof s.others === "object" ? s.others : null,
    });
  }
  return rows;
}

export function parseCalls(convs: { conv: GhlConversation; messages: GhlMessage[] }[], day: string, tz: string | null): FactRow[] {
  const seen = new Set<string>();
  const rows: FactRow[] = [];
  for (const { conv, messages } of convs) {
    for (const m of messages) {
      if (!m.id || !m.dateAdded || seen.has(m.id) || !isCall(m)) continue;
      if (localDay(m.dateAdded, tz) !== day) continue;
      seen.add(m.id);
      // Duration lives in callDuration or meta.call.duration (assumed from the
      // docs and the reconcile code); neither means the shape changed: fail
      // loudly rather than store a 0-second call.
      if (m.callDuration == null && m.meta?.call?.duration == null) {
        throw new UnexpectedShapeError("HighLevel", "call message without callDuration or meta.call.duration");
      }
      const status = text(m.callStatus) ?? text(m.meta?.call?.status);
      rows.push({
        day,
        call_id: m.id,
        started_at: new Date(m.dateAdded).toISOString(),
        duration_seconds: Math.max(0, int(m.callDuration ?? m.meta?.call?.duration)),
        answered: status ? ANSWERED.has(status.toLowerCase()) : false,
        direction: text(m.direction),
        call_status: status,
        contact_name: text(m.contactName) ?? text(conv.contactName) ?? text(conv.fullName),
        contact_phone: text(m.contactPhone) ?? text(conv.phone),
      });
    }
  }
  return rows;
}

export function formsPath(locationId: string, start: Date, end: Date, page: number): string {
  const qs = new URLSearchParams({
    locationId,
    limit: String(PAGE_LIMIT),
    page: String(page),
    startAt: start.toISOString(),
    endAt: end.toISOString(),
  });
  return `/forms/submissions?${qs}`;
}

export function conversationsPath(locationId: string, since: Date, page: number): string {
  const qs = new URLSearchParams({
    locationId,
    limit: String(PAGE_LIMIT),
    page: String(page),
    lastMessageType: "TYPE_CALL",
    startAfterDate: String(since.getTime()),
    sortBy: "last_message_date",
    sort: "desc",
  });
  return `/conversations/search?${qs}`;
}

export async function fetchDay(source: SourceRow, day: string, login: FetchLogin): Promise<FetchDayResult> {
  assertDay(day);
  if (source.kind !== "GHL") throw new Error(`ghl fetcher got a ${source.kind} source`);
  const session = new FetchSession(source, login);
  const loc = source.externalId;
  const tz = source.timeZone;
  const start = dayStartUtc(day, tz);
  const end = dayStartUtc(addDays(day, 1), tz);

  const subs: GhlSubmission[] = [];
  for (let page = 1; page <= MAX_FORM_PAGES; page++) {
    const r = await json<{ submissions?: GhlSubmission[]; meta?: { nextPage?: number | null } }>(session, formsPath(loc, start, end, page));
    const batch = r.submissions ?? [];
    subs.push(...batch);
    if (batch.length < PAGE_LIMIT || r.meta?.nextPage == null) break;
  }

  const convs: GhlConversation[] = [];
  for (let page = 1; page <= MAX_CONVERSATION_PAGES; page++) {
    const r = await json<{ conversations?: GhlConversation[] }>(session, conversationsPath(loc, start, page));
    const batch = r.conversations ?? [];
    convs.push(...batch);
    if (batch.length < PAGE_LIMIT) break;
  }
  const withMessages: { conv: GhlConversation; messages: GhlMessage[] }[] = [];
  for (const conv of convs) {
    if (!conv.id) continue;
    const r = await json<{ messages?: { messages?: GhlMessage[] }; results?: GhlMessage[] }>(
      session,
      `/conversations/${encodeURIComponent(conv.id)}/messages?limit=100`,
    );
    withMessages.push({ conv, messages: r.messages?.messages ?? r.results ?? [] });
  }

  const forms = parseForms(subs, day, tz);
  const calls = parseCalls(withMessages, day, tz);
  return {
    table: "ghl_form",
    rows: forms,
    totals: [{ day, submissions: forms.length }],
    flags: {},
    also: [
      {
        table: "ghl_call",
        rows: calls,
        totals: [
          {
            day,
            calls: calls.length,
            answered_calls: calls.filter((c) => c.answered).length,
            first_time_calls: 0,
            duration_seconds: calls.reduce((a, c) => a + (c.duration_seconds as number), 0),
          },
        ],
      },
    ],
  };
}
