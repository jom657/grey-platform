// Google Ads fetcher (analytics store design §4.3, §4.5, §5): campaign × day
// rows from `campaign`, and the account's own day totals from `customer` (all
// campaign types, removed campaigns included), never the sum of the rows.
// cost_micros stays an int64 digit string (bigint), conversions a decimal string
// (numeric(18,4)); nothing goes through a float on the way to the database.
//
// A whole window is one GAQL query per resource (`segments.date BETWEEN`), so a
// 30-day re-pull costs the shared developer token 2 requests, not 60 (Phase C
// review C-1).
import type { FactRow, TotalsRow } from "../load";
import { adsSearch } from "./ads-http";
import { FetchSession } from "./session";
import {
  UnexpectedShapeError,
  assertDay,
  dec4,
  int64,
  windowDays,
  type FetchDayResult,
  type FetchLogin,
  type SourceRow,
} from "./types";

const METRICS = [
  "metrics.cost_micros",
  "metrics.clicks",
  "metrics.impressions",
  "metrics.interactions",
  "metrics.conversions",
  "metrics.conversions_value",
  "metrics.phone_calls",
];

// Google refuses metrics.phone_calls on `customer` (400 INVALID_ARGUMENT,
// PROHIBITED_METRIC_IN_SELECT_OR_WHERE_CLAUSE), so the day totals take it from
// the campaign rows (every campaign, removed ones included) instead.
const TOTALS_METRICS = METRICS.filter((m) => m !== "metrics.phone_calls");

/** `segments.date = 'day'` for one day, `BETWEEN` for a window. */
export function dateFilter(from: string, to: string = from): string {
  assertDay(from);
  assertDay(to);
  return from === to ? `segments.date = '${from}'` : `segments.date BETWEEN '${from}' AND '${to}'`;
}

export function campaignQuery(from: string, to: string = from): string {
  return [
    "SELECT campaign.id, campaign.name, campaign.advertising_channel_type, segments.date,",
    `  ${METRICS.join(", ")}`,
    "FROM campaign",
    `WHERE ${dateFilter(from, to)}`,
  ].join("\n");
}

export function totalsQuery(from: string, to: string = from): string {
  return [`SELECT segments.date, ${TOTALS_METRICS.join(", ")}`, "FROM customer", `WHERE ${dateFilter(from, to)}`].join("\n");
}

export interface AdsMetrics {
  costMicros?: string | number;
  clicks?: string | number;
  impressions?: string | number;
  interactions?: string | number;
  conversions?: number | string;
  conversionsValue?: number | string;
  phoneCalls?: string | number;
}

export function measures(m: AdsMetrics | undefined): Record<string, string> {
  return {
    cost_micros: int64(m?.costMicros),
    clicks: int64(m?.clicks),
    impressions: int64(m?.impressions),
    interactions: int64(m?.interactions),
    conversions: dec4(m?.conversions),
    conversions_value: dec4(m?.conversionsValue),
    phone_calls: int64(m?.phoneCalls),
  };
}

type Dated = { segments?: { date?: string } };
type CampaignResult = Dated & {
  campaign?: { id?: string | number; name?: string; advertisingChannelType?: string };
  metrics?: AdsMetrics;
};

/**
 * The row's day: segments.date (selected in every query). A one-day query may
 * omit it (the day is known); in a window it must be there and inside it.
 */
export function rowDay(raw: Dated, days: string[]): string {
  const d = raw.segments?.date;
  if (d && days.includes(d)) return d;
  if (!d && days.length === 1) return days[0];
  throw new UnexpectedShapeError("Google Ads", d ? `segments.date ${d} outside ${days[0]}..${days.at(-1)}` : "row without segments.date");
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function parseCampaignRows(results: unknown[], days: string | string[]): FactRow[] {
  const list = typeof days === "string" ? [days] : days;
  const rows: FactRow[] = [];
  const seen = new Set<string>();
  for (const raw of results as CampaignResult[]) {
    const id = raw.campaign?.id;
    if (id == null || id === "") continue;
    const externalId = String(id);
    const day = rowDay(raw, list);
    const key = `${day}\u0000${externalId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({
      day,
      campaign_external_id: externalId,
      campaign_name: raw.campaign?.name?.trim() || externalId,
      campaign_type: raw.campaign?.advertisingChannelType ?? null,
      ...measures(raw.metrics),
    });
  }
  return rows.sort((a, b) => cmp(a.day, b.day) || cmp(a.campaign_external_id as string, b.campaign_external_id as string));
}

/**
 * One totals row per day of the window; a day with no customer row (no
 * activity) is explicit zeros. phone_calls is the sum of that day's campaign
 * rows (see TOTALS_METRICS).
 */
export function parseTotalsWindow(results: unknown[], days: string[], campaignRows: FactRow[] = []): TotalsRow[] {
  const byDay = new Map<string, AdsMetrics | undefined>();
  for (const raw of results as (Dated & { metrics?: AdsMetrics })[]) byDay.set(rowDay(raw, days), raw.metrics);
  const calls = new Map<string, bigint>();
  for (const r of campaignRows) calls.set(r.day, (calls.get(r.day) ?? BigInt(0)) + BigInt(String(r.phone_calls ?? "0")));
  return days.map((day) => ({ day, ...measures(byDay.get(day)), phone_calls: String(calls.get(day) ?? BigInt(0)) }));
}

export function parseTotals(results: unknown[], day: string, campaignRows: FactRow[] = []): TotalsRow {
  return parseTotalsWindow(results, [day], campaignRows)[0];
}

export async function fetchWindow(source: SourceRow, from: string, to: string, login: FetchLogin): Promise<FetchDayResult> {
  const days = windowDays(from, to);
  if (source.kind !== "GOOGLE_ADS") throw new Error(`ads fetcher got a ${source.kind} source`);
  const session = new FetchSession(source, login);
  const totals = await adsSearch(session, source.externalId, totalsQuery(from, to));
  const campaigns = await adsSearch(session, source.externalId, campaignQuery(from, to));
  const rows = parseCampaignRows(campaigns, days);
  return {
    table: "ads_campaign_day",
    rows,
    totals: parseTotalsWindow(totals, days, rows),
    flags: {},
  };
}

export function fetchDay(source: SourceRow, day: string, login: FetchLogin): Promise<FetchDayResult> {
  return fetchWindow(source, day, day, login);
}
