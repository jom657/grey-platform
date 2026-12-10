// Shared types for the analytics fetchers (analytics store design §5–6, Task C4).
// A fetcher reads one source for one day from the source's API and returns rows
// and totals shaped for loadWindow (src/lib/analytics-store/load.ts). Fetchers
// only read: nothing here sends anything anywhere.
import type { ResolvedLogin } from "@/lib/platform/client-login";
import type { DayFlags, FactRow, LoadWindowInput, TotalsRow } from "../load";
import type { FactTable } from "../load-tables";

/** ClientDataSourceId.service values the fetchers handle (= analytics_meta.source.kind). */
export type SourceKind = "GOOGLE_GSC" | "GOOGLE_GA" | "GOOGLE_ADS" | "GOOGLE_GBP" | "FACEBOOK_ADS" | "CALLRAIL" | "GHL";

export const GOOGLE_KINDS = ["GOOGLE_GSC", "GOOGLE_GA", "GOOGLE_ADS", "GOOGLE_GBP"] as const;
export type GoogleKind = (typeof GOOGLE_KINDS)[number];

export function isGoogleKind(kind: string): kind is GoogleKind {
  return (GOOGLE_KINDS as readonly string[]).includes(kind);
}

/**
 * One connected property (analytics_meta.source plus its client): a GSC site, a
 * GA4 property, an Ads customer, a GBP location, a Facebook ad account, a
 * CallRail company or a HighLevel location. Two properties of one kind are two
 * sources, so they never mix.
 */
export interface SourceRow {
  /** ClientDataSourceId.analyticsKey = analytics source_id. */
  sourceId: number;
  clientAccountId: string;
  agencyId: string;
  kind: SourceKind;
  /** GA = property digits, GSC = the site as Google lists it, Ads = digits, GBP = bare location id (B5 formats). */
  externalId: string;
  timeZone: string | null;
  currency: string | null;
  active: boolean;
  /** GOOGLE_ADS on the grey Ads manager: CustomerClientLink status (only ACTIVE runs). */
  linkStatus: string | null;
}

/** Quality flags for source_day_status (same fields as loadWindow's DayFlags). */
export type QualityFlags = DayFlags;

/**
 * A non-Google login: the agency's own connection (CallRail API key, Meta user
 * token) or the HighLevel location's own install. `credentialKey` identifies
 * the account behind it, for rate limiting; it never holds a secret.
 */
export type AgencyConnectionLogin =
  | { kind: "CALLRAIL"; agencyId: string; apiKey: string; accountId: string; credentialKey: string }
  | { kind: "META"; agencyId: string; userToken: string; credentialKey: string }
  | { kind: "GHL"; locationId: string; credentialKey: string };

export type FetchLogin = ResolvedLogin | AgencyConnectionLogin;

export function isGoogleLogin(login: FetchLogin): login is ResolvedLogin {
  return "auth" in login;
}

/** One table's load. */
export interface TableLoad {
  table: FactTable;
  rows: FactRow[];
  totals: TotalsRow[];
}

/**
 * What fetchDay returns: `rows`/`totals` for the fetcher's main table plus the
 * day's quality flags. Sources that fill several tables from one pull (GA4's five
 * dimension tables, LSA leads + messages, HighLevel forms + calls) list the
 * others in `also`.
 */
export interface FetchDayResult {
  table: FactTable;
  rows: FactRow[];
  totals: TotalsRow[];
  flags: QualityFlags;
  /** Window results: flags per day (else `flags` applies to every day). */
  dayFlags?: Record<string, QualityFlags>;
  also?: TableLoad[];
}

export type FetchDay = (source: SourceRow, day: string, login: FetchLogin) => Promise<FetchDayResult>;

/** Every table load of a result, main table first. */
export function tableLoads(result: FetchDayResult): TableLoad[] {
  return [{ table: result.table, rows: result.rows, totals: result.totals }, ...(result.also ?? [])];
}

/** The loadWindow inputs for one fetched day (one per table). */
export function loadInputsFor(sourceId: number, day: string, result: FetchDayResult): LoadWindowInput[] {
  return tableLoads(result).map((t) => ({
    sourceId,
    table: t.table,
    from: day,
    to: day,
    rows: t.rows,
    totals: t.totals,
    dayFlags: { [day]: result.flags },
  }));
}

/**
 * Google's own reason from an error body, e.g. `queryError=PROHIBITED_FIELD_COMBINATION: ...`
 * (Ads nests it in `error.details[].errors[]`), or null when the body has none.
 */
export function googleErrorReason(detail: string): string | null {
  try {
    const body = JSON.parse(detail) as {
      error?: {
        message?: string;
        status?: string;
        errors?: Array<{ reason?: string; message?: string }>;
        details?: Array<{ errors?: Array<{ errorCode?: Record<string, unknown>; message?: string }> }>;
      };
    };
    const reasons = (body.error?.details ?? [])
      .flatMap((d) => d.errors ?? [])
      .map((e) => {
        const code = Object.entries(e.errorCode ?? {})
          .map(([k, v]) => `${k}=${String(v)}`)
          .join(",");
        return [code, e.message].filter(Boolean).join(": ");
      })
      .filter(Boolean);
    if (reasons.length) return reasons.join("; ");
    // The standard Google API shape (Search Console, GA4): { error: { code, message, status, errors: [{ reason, message }] } }.
    const std = body.error;
    const text = (std?.errors ?? [])
      .map((e) => [e.reason, e.message].filter(Boolean).join(": "))
      .filter(Boolean)
      .join("; ");
    const out = text || [std?.status, std?.message].filter(Boolean).join(": ");
    return out ? out.slice(0, 200) : null;
  } catch {
    return null;
  }
}

/** A non-2xx answer from a source API. The body excerpt never includes a token. */
export class FetchHttpError extends Error {
  /** Google's own reason from the body (see googleErrorReason), null when there is none. */
  reason: string | null;
  constructor(
    public status: number,
    public api: string,
    detail: string,
  ) {
    const reason = detail ? googleErrorReason(detail) : null;
    const excerpt = reason ? `${reason.slice(0, 400)} | ${detail.slice(0, 200)}` : detail.slice(0, 300);
    super(`${api} returned ${status}${excerpt ? `: ${excerpt}` : ""}`);
    this.name = "FetchHttpError";
    this.reason = reason;
  }
}

/** The source's own quota is spent; retry after `retryAt` (the C5 worker reschedules). */
export class FetchQuotaError extends Error {
  constructor(
    public api: string,
    public retryAt: Date,
    detail: string,
  ) {
    super(`${api} quota exhausted (${detail}); retry after ${retryAt.toISOString()}`);
    this.name = "FetchQuotaError";
  }
}

/**
 * A non-Google login that can't be used: `not_connected`, `broken` (marked
 * BROKEN after a 401, or already BROKEN) or `feature_off`. Google logins throw
 * ClientLoginError with the same codes.
 */
export class SourceLoginError extends Error {
  constructor(
    public code: "not_connected" | "broken" | "feature_off",
    public kind: SourceKind,
  ) {
    super(`No usable ${kind} login (${code})`);
    this.name = "SourceLoginError";
  }
}

/**
 * The API refused this one property (a 401 after a successful refresh, or a
 * non-quota 403) on a login that serves other clients too (the grey account,
 * an agency's own Google). Only this source is skipped and recorded; the
 * shared login stays CONNECTED (Phase C review I-4). A dead grant is found by
 * the refresh itself (invalid_grant), which the resolver marks BROKEN.
 */
export class SourceAccessError extends Error {
  readonly code = "access_denied" as const;
  constructor(
    public kind: SourceKind,
    detail: string,
  ) {
    super(`The ${kind} API refused this property (${detail.slice(0, 200)}); check the client's access`);
    this.name = "SourceAccessError";
  }
}

/**
 * A response without a field the fetcher relies on (an API shape assumed from
 * the docs). Fails the window loudly instead of loading zeros (Phase C review
 * I-7); a retry would get the same shape, so it isn't retried.
 */
export class UnexpectedShapeError extends Error {
  constructor(
    public api: string,
    detail: string,
  ) {
    super(`unexpected response shape from ${api}: ${detail}`);
    this.name = "UnexpectedShapeError";
  }
}

/** Fetch a whole window (inclusive days) for one source: one result spanning from..to. */
export type FetchWindow = (source: SourceRow, from: string, to: string, login: FetchLogin) => Promise<FetchDayResult>;

/** Every day from..to inclusive. */
export function windowDays(from: string, to: string): string[] {
  assertDay(from);
  assertDay(to);
  if (to < from) throw new Error(`window ${from}..${to} is reversed`);
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/**
 * Merge per-day results (GSC and GA4 must be fetched one day per request, §5)
 * into one result per table covering the window; flags are kept per day.
 */
export function mergeDayResults(days: { day: string; result: FetchDayResult }[]): FetchDayResult {
  if (!days.length) throw new Error("mergeDayResults: no days");
  const first = days[0].result;
  const tables = new Map<FactTable, TableLoad>();
  const dayFlags: Record<string, QualityFlags> = {};
  for (const { day, result } of days) {
    dayFlags[day] = { ...(result.dayFlags?.[day] ?? result.flags) };
    for (const t of tableLoads(result)) {
      const acc = tables.get(t.table) ?? { table: t.table, rows: [], totals: [] };
      acc.rows.push(...t.rows);
      acc.totals.push(...t.totals);
      tables.set(t.table, acc);
    }
  }
  const main = tables.get(first.table)!;
  return {
    table: first.table,
    rows: main.rows,
    totals: main.totals,
    flags: {},
    dayFlags,
    also: [...tables.values()].filter((t) => t.table !== first.table),
  };
}

/** The loadWindow inputs for one fetched window (one per table, each covering from..to). */
export function loadInputsForWindow(sourceId: number, from: string, to: string, result: FetchDayResult): LoadWindowInput[] {
  const days = windowDays(from, to);
  const dayFlags: Record<string, DayFlags> = {};
  for (const d of days) dayFlags[d] = result.dayFlags?.[d] ?? result.flags;
  return tableLoads(result).map((t) => ({ sourceId, table: t.table, from, to, rows: t.rows, totals: t.totals, dayFlags }));
}

/** One zero-filled totals row per day, from rows already keyed by day. */
export function totalsPerDay<T extends Record<string, unknown>>(days: string[], byDay: Map<string, T>, zero: () => T): TotalsRow[] {
  return days.map((day) => ({ ...(byDay.get(day) ?? zero()), day }));
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function assertDay(day: string): void {
  if (!DAY_RE.test(day) || new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day) {
    throw new Error(`fetchDay: invalid day ${day}`);
  }
}

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** An API number (number or numeric string) as a finite number; 0 when absent. */
export function num(v: unknown): number {
  if (v == null || v === "") return 0;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

/** A count as a safe integer. */
export function int(v: unknown): number {
  return Math.round(num(v));
}

/** An int64 (Google returns them as strings) as a digit string, lossless. */
export function int64(v: unknown): string {
  if (typeof v === "string" && /^-?\d{1,19}$/.test(v)) return v.replace(/^(-?)0+(?=\d)/, "$1");
  return String(Math.round(num(v)));
}

/** A decimal as a string with at most 4 places (numeric(18,4)), no float drift in the text. */
export function dec4(v: unknown): string {
  return (Math.round(num(v) * 10_000) / 10_000).toFixed(4).replace(/\.?0+$/, "") || "0";
}

/** Sum of int64 digit strings. */
export function sumInt64(values: string[]): string {
  return values.reduce((a, b) => a + BigInt(b), BigInt(0)).toString();
}

/**
 * A money amount given as a decimal string in currency units ("12.34") to micros
 * ("12340000"), by string arithmetic so no float rounding creeps in.
 */
export function unitsToMicros(v: unknown): string {
  if (v == null || v === "") return "0";
  const s = String(v).trim();
  const m = s.match(/^(-?)(\d*)(?:\.(\d*))?$/);
  if (!m) throw new Error(`not a money amount: ${s.slice(0, 20)}`);
  const [, sign, whole, frac = ""] = m;
  // Round half up at the 7th decimal.
  const padded = (frac + "0000000").slice(0, 7);
  let micros = BigInt(whole || "0") * BigInt(1_000_000) + BigInt(padded.slice(0, 6));
  if (Number(padded[6]) >= 5) micros += BigInt(1);
  return micros === BigInt(0) ? "0" : `${sign}${micros}`;
}

/** The calendar date of an instant in an IANA time zone (UTC when tz is missing or invalid). */
export function localDay(instant: string | Date, timeZone: string | null): string {
  const d = typeof instant === "string" ? new Date(instant) : instant;
  if (Number.isNaN(d.getTime())) throw new Error("localDay: invalid instant");
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: timeZone || "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

/** The UTC instant at which `day` starts in `timeZone`. */
export function dayStartUtc(day: string, timeZone: string | null): Date {
  const asUtc = Date.parse(`${day}T00:00:00Z`);
  if (!timeZone) return new Date(asUtc);
  try {
    const dtf = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    // Two passes cover a DST change between the guess and the real start.
    let guess = asUtc;
    for (let i = 0; i < 2; i++) {
      const p: Record<string, string> = {};
      for (const part of dtf.formatToParts(new Date(guess))) p[part.type] = part.value;
      const wall = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
      guess = asUtc - (wall - guess);
    }
    return new Date(guess);
  } catch {
    return new Date(asUtc);
  }
}
