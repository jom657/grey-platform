// CallRail fetcher (analytics store design §4.5): every call of the source's
// CallRail company in the window (one listing per window), through the existing CallRail client
// (src/lib/callrail/client.ts, `callrailFetch` with the agency's own API key).
// Calls are not capped, so analytics_agg.calls_day is counted from the full list.
// The day is the call's local date as CallRail reports it (start_time carries
// the company's offset).
import { callrailFetch } from "@/lib/callrail/client";
import type { FactRow } from "../load";
import { FetchSession } from "./session";
import { UnexpectedShapeError, int, isGoogleLogin, windowDays, type FetchDayResult, type FetchLogin, type SourceRow } from "./types";

const PER_PAGE = 250;
const MAX_PAGES = 40;
export const CALL_FIELDS = "company_id,first_call,source,source_name,transcription";

export interface CallrailRawCall {
  id?: string | number;
  company_id?: string;
  answered?: boolean | null;
  direction?: string;
  duration?: number | string | null;
  start_time?: string;
  first_call?: boolean;
  source?: string;
  source_name?: string;
  tracking_phone_number?: string;
  customer_name?: string;
  customer_phone_number?: string;
  recording?: string | null;
  transcription?: string | null;
}

export function callsPath(accountId: string, companyId: string, from: string, page: number, to: string = from): string {
  const qs = new URLSearchParams({
    company_id: companyId,
    start_date: from,
    end_date: to,
    fields: CALL_FIELDS,
    per_page: String(PER_PAGE),
    page: String(page),
    sort: "start_time",
    order: "asc",
  });
  return `/a/${encodeURIComponent(accountId)}/calls.json?${qs}`;
}

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Fields the totals depend on: requested explicitly (CALL_FIELDS) or always present; a missing one is a shape change, not a zero. */
const REQUIRED: (keyof CallrailRawCall)[] = ["answered", "duration", "first_call"];

export function parseCalls(raw: CallrailRawCall[], days: string | string[], companyId: string): FactRow[] {
  const list = typeof days === "string" ? [days] : days;
  const rows: FactRow[] = [];
  const seen = new Set<string>();
  for (const c of raw) {
    const id = c.id == null ? "" : String(c.id);
    const start = text(c.start_time);
    if (!id || !start || seen.has(id)) continue;
    // CallRail scopes by company already; a stray other-company call is dropped.
    if (c.company_id && c.company_id !== companyId) continue;
    // The local date as CallRail wrote it ("2026-11-30T14:03:22.000-05:00").
    const day = start.slice(0, 10);
    if (!list.includes(day)) continue;
    for (const k of REQUIRED) {
      if (!(k in c)) throw new UnexpectedShapeError("CallRail", `call without ${k}`);
    }
    seen.add(id);
    rows.push({
      day,
      call_id: id,
      started_at: start,
      duration_seconds: Math.max(0, int(c.duration)),
      answered: c.answered === true,
      first_call: c.first_call === true,
      direction: text(c.direction),
      lead_source: text(c.source_name) ?? text(c.source),
      tracking_number: text(c.tracking_phone_number),
      caller_name: text(c.customer_name),
      caller_phone: text(c.customer_phone_number),
      recording_url: text(c.recording),
      transcript: text(c.transcription),
    });
  }
  return rows;
}

export async function fetchWindow(source: SourceRow, from: string, to: string, login: FetchLogin): Promise<FetchDayResult> {
  const days = windowDays(from, to);
  if (source.kind !== "CALLRAIL") throw new Error(`callrail fetcher got a ${source.kind} source`);
  const session = new FetchSession(source, login);
  const raw: CallrailRawCall[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const json = await session.call("callrail", (l) => {
      if (isGoogleLogin(l) || l.kind !== "CALLRAIL") throw new Error("a CallRail source needs the agency's CallRail login");
      return callrailFetch<{ calls?: CallrailRawCall[]; total_pages?: number }>(l.apiKey, callsPath(l.accountId, source.externalId, from, page, to));
    });
    if (!Array.isArray(json?.calls)) throw new UnexpectedShapeError("CallRail", "calls listing without a calls array");
    raw.push(...json.calls);
    if (page >= (json.total_pages ?? 1)) break;
  }
  const rows = parseCalls(raw, days, source.externalId);
  return {
    table: "callrail_call",
    rows,
    totals: days.map((day) => {
      const d = rows.filter((r) => r.day === day);
      return {
        day,
        calls: d.length,
        answered_calls: d.filter((r) => r.answered).length,
        first_time_calls: d.filter((r) => r.first_call).length,
        duration_seconds: d.reduce((a, r) => a + (r.duration_seconds as number), 0),
      };
    }),
    flags: {},
  };
}

export function fetchDay(source: SourceRow, day: string, login: FetchLogin): Promise<FetchDayResult> {
  return fetchWindow(source, day, day, login);
}
