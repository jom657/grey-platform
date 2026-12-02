// CallRail fetcher (analytics store design §4.5): every call of the source's
// CallRail company on the day, through the existing CallRail client
// (src/lib/callrail/client.ts, `callrailFetch` with the agency's own API key).
// Calls are not capped, so analytics_agg.calls_day is counted from the full list.
// The day is the call's local date as CallRail reports it (start_time carries
// the company's offset).
import { callrailFetch } from "@/lib/callrail/client";
import type { FactRow } from "../load";
import { FetchSession } from "./session";
import { assertDay, int, isGoogleLogin, type FetchDayResult, type FetchLogin, type SourceRow } from "./types";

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

export function callsPath(accountId: string, companyId: string, day: string, page: number): string {
  const qs = new URLSearchParams({
    company_id: companyId,
    start_date: day,
    end_date: day,
    fields: CALL_FIELDS,
    per_page: String(PER_PAGE),
    page: String(page),
    sort: "start_time",
    order: "asc",
  });
  return `/a/${encodeURIComponent(accountId)}/calls.json?${qs}`;
}

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

export function parseCalls(raw: CallrailRawCall[], day: string, companyId: string): FactRow[] {
  const rows: FactRow[] = [];
  const seen = new Set<string>();
  for (const c of raw) {
    const id = c.id == null ? "" : String(c.id);
    const start = text(c.start_time);
    if (!id || !start || seen.has(id)) continue;
    // CallRail scopes by company already; a stray other-company call is dropped.
    if (c.company_id && c.company_id !== companyId) continue;
    // The local date as CallRail wrote it ("2026-11-30T14:03:22.000-05:00").
    if (start.slice(0, 10) !== day) continue;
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

export async function fetchDay(source: SourceRow, day: string, login: FetchLogin): Promise<FetchDayResult> {
  assertDay(day);
  if (source.kind !== "CALLRAIL") throw new Error(`callrail fetcher got a ${source.kind} source`);
  const session = new FetchSession(source, login);
  const raw: CallrailRawCall[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const json = await session.call("callrail", (l) => {
      if (isGoogleLogin(l) || l.kind !== "CALLRAIL") throw new Error("a CallRail source needs the agency's CallRail login");
      return callrailFetch<{ calls?: CallrailRawCall[]; total_pages?: number }>(l.apiKey, callsPath(l.accountId, source.externalId, day, page));
    });
    raw.push(...(json.calls ?? []));
    if (page >= (json.total_pages ?? 1)) break;
  }
  const rows = parseCalls(raw, day, source.externalId);
  return {
    table: "callrail_call",
    rows,
    totals: [
      {
        day,
        calls: rows.length,
        answered_calls: rows.filter((r) => r.answered).length,
        first_time_calls: rows.filter((r) => r.first_call).length,
        duration_seconds: rows.reduce((a, r) => a + (r.duration_seconds as number), 0),
      },
    ],
    flags: {},
  };
}
