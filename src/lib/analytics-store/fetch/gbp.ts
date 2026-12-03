// GBP performance fetcher (analytics store design §4.5; parity spec §6.3): the
// Business Profile Performance API's daily metrics for one location (one
// source per location), one window per request. Every metric comes back whole
// (nothing is capped), so the day totals are the same response grouped into
// analytics_agg.gbp_day's columns. A metric Google omits for the day is 0.
import type { FactRow, TotalsRow } from "../load";
import { googleJson } from "./google-http";
import { FetchSession } from "./session";
import { UnexpectedShapeError, int, windowDays, type FetchDayResult, type FetchLogin, type SourceRow } from "./types";

const BASE = "https://businessprofileperformance.googleapis.com/v1";

/** The daily metrics fetched; each is a GOOGLE_GBP row in analytics_meta.metric. */
export const GBP_METRICS = [
  "BUSINESS_IMPRESSIONS_DESKTOP_MAPS",
  "BUSINESS_IMPRESSIONS_DESKTOP_SEARCH",
  "BUSINESS_IMPRESSIONS_MOBILE_MAPS",
  "BUSINESS_IMPRESSIONS_MOBILE_SEARCH",
  "BUSINESS_CONVERSATIONS",
  "BUSINESS_DIRECTION_REQUESTS",
  "CALL_CLICKS",
  "WEBSITE_CLICKS",
  "BUSINESS_BOOKINGS",
  "BUSINESS_FOOD_ORDERS",
  "BUSINESS_FOOD_MENU_CLICKS",
] as const;

export function metricsUrl(locationId: string, from: string, to: string = from): string {
  const [y, m, d] = from.split("-").map(Number);
  const [y2, m2, d2] = to.split("-").map(Number);
  const qs = [
    ...GBP_METRICS.map((x) => `dailyMetrics=${x}`),
    `dailyRange.start_date.year=${y}`,
    `dailyRange.start_date.month=${m}`,
    `dailyRange.start_date.day=${d}`,
    `dailyRange.end_date.year=${y2}`,
    `dailyRange.end_date.month=${m2}`,
    `dailyRange.end_date.day=${d2}`,
  ].join("&");
  return `${BASE}/locations/${encodeURIComponent(locationId)}:fetchMultiDailyMetricsTimeSeries?${qs}`;
}

interface DatedValue {
  date?: { year?: number; month?: number; day?: number };
  value?: string;
}

export interface GbpResponse {
  multiDailyMetricTimeSeries?: {
    dailyMetricTimeSeries?: { dailyMetric?: string; timeSeries?: { datedValues?: DatedValue[] } }[];
  }[];
}

const pad = (n: number | undefined) => String(n ?? 0).padStart(2, "0");

export function parseGbpWindow(json: GbpResponse, days: string[]): { rows: FactRow[]; totals: TotalsRow[] } {
  if (!json || !Array.isArray(json.multiDailyMetricTimeSeries)) {
    throw new UnexpectedShapeError("Business Profile Performance", "response without multiDailyMetricTimeSeries");
  }
  const values = new Map<string, Map<string, number>>(days.map((d) => [d, new Map<string, number>(GBP_METRICS.map((m) => [m, 0]))]));
  for (const group of json.multiDailyMetricTimeSeries) {
    for (const series of group.dailyMetricTimeSeries ?? []) {
      const metric = series.dailyMetric;
      if (!metric || !(GBP_METRICS as readonly string[]).includes(metric)) continue;
      for (const dv of series.timeSeries?.datedValues ?? []) {
        const d = dv.date ? `${dv.date.year}-${pad(dv.date.month)}-${pad(dv.date.day)}` : "";
        const dayValues = values.get(d);
        // A value Google omits for a day is 0 (it leaves out zeros).
        if (dayValues) dayValues.set(metric, (dayValues.get(metric) ?? 0) + int(dv.value));
      }
    }
  }
  const rows: FactRow[] = [];
  const totals: TotalsRow[] = [];
  for (const day of days) {
    const one = dayParts(day, values.get(day)!);
    rows.push(...one.rows);
    totals.push(one.totals);
  }
  return { rows, totals };
}

export function parseGbp(json: GbpResponse, day: string): { rows: FactRow[]; totals: TotalsRow } {
  const r = parseGbpWindow(json, [day]);
  return { rows: r.rows, totals: r.totals[0] };
}

function dayParts(day: string, values: Map<string, number>): { rows: FactRow[]; totals: TotalsRow } {
  const v = (m: string) => values.get(m) ?? 0;
  const rows: FactRow[] = GBP_METRICS.map((metric) => ({ day, metric, value: v(metric) }));
  const totals: TotalsRow = {
    day,
    impressions_maps: v("BUSINESS_IMPRESSIONS_DESKTOP_MAPS") + v("BUSINESS_IMPRESSIONS_MOBILE_MAPS"),
    impressions_search: v("BUSINESS_IMPRESSIONS_DESKTOP_SEARCH") + v("BUSINESS_IMPRESSIONS_MOBILE_SEARCH"),
    call_clicks: v("CALL_CLICKS"),
    website_clicks: v("WEBSITE_CLICKS"),
    direction_requests: v("BUSINESS_DIRECTION_REQUESTS"),
    conversations: v("BUSINESS_CONVERSATIONS"),
    bookings: v("BUSINESS_BOOKINGS"),
  };
  return { rows, totals };
}

export async function fetchWindow(source: SourceRow, from: string, to: string, login: FetchLogin): Promise<FetchDayResult> {
  const days = windowDays(from, to);
  if (source.kind !== "GOOGLE_GBP") throw new Error(`gbp fetcher got a ${source.kind} source`);
  const session = new FetchSession(source, login);
  const url = metricsUrl(source.externalId, from, to);
  const json = await session.call("gbp", (l) => googleJson<GbpResponse>("Business Profile Performance", l, url));
  const { rows, totals } = parseGbpWindow(json, days);
  return { table: "gbp_metric_day", rows, totals, flags: {} };
}

export function fetchDay(source: SourceRow, day: string, login: FetchLogin): Promise<FetchDayResult> {
  return fetchWindow(source, day, day, login);
}
