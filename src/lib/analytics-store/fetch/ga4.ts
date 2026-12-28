// GA4 fetcher (analytics store design §4.3, §4.5, §5): GA4 Data API v1beta
// runReport on the source's property, one day per request, every request with
// `returnPropertyQuota` so the limiter stops before the property's tokens run
// out (rate-limit.ts).
//
// - totals: a no-dimension report → analytics_agg.ga_day (the property's own
//   totals; users are day-grain `*_distinct`, never summed). Shared by all five
//   GA tables, since loadWindow needs the day's totals with each.
// - detail: one report per dimension (channel group, source/medium, country,
//   page title, event name), top N each, ordered by its main metric then text so
//   re-pulls are identical.
// - flags: `sampled` (samplingMetadatas), `thresholded` (subjectToThresholding),
//   `otherRow` (GA folded rows into "(other)").
import type { FactRow, TotalsRow } from "../load";
import type { FactTable } from "../load-tables";
import { googleJson } from "./google-http";
import { rateLimiter, type Ga4PropertyQuota } from "./rate-limit";
import { FetchSession } from "./session";
import { UnexpectedShapeError, assertDay, int, type FetchDayResult, type FetchLogin, type QualityFlags, type SourceRow, type TableLoad } from "./types";

const BASE = "https://analyticsdata.googleapis.com/v1beta";

export interface Ga4Report {
  kind?: string;
  dimensionHeaders?: { name?: string }[];
  metricHeaders?: { name?: string; type?: string }[];
  rows?: { dimensionValues?: { value?: string }[]; metricValues?: { value?: string }[] }[];
  rowCount?: number;
  metadata?: {
    samplingMetadatas?: unknown[];
    subjectToThresholding?: boolean;
    dataLossFromOtherRow?: boolean;
  };
  propertyQuota?: Ga4PropertyQuota;
}

const TOTAL_METRICS = [
  ["sessions", "sessions"],
  ["engagedSessions", "engaged_sessions"],
  ["keyEvents", "key_events"],
  ["screenPageViews", "screen_page_views"],
  ["totalUsers", "total_users_distinct"],
  ["newUsers", "new_users_distinct"],
  ["activeUsers", "active_users_distinct"],
] as const;

interface DetailSpec {
  table: FactTable;
  dimension: string;
  /** Row key of the text (the dictionary's text column). */
  textColumn: string;
  /** GA metric → column; the first one orders the top N. */
  metrics: [string, string][];
  limit: number;
}

export const GA4_DETAIL: DetailSpec[] = [
  {
    table: "ga_channel_day",
    dimension: "sessionDefaultChannelGroup",
    textColumn: "channel_name",
    metrics: [
      ["sessions", "sessions"],
      ["engagedSessions", "engaged_sessions"],
      ["keyEvents", "key_events"],
      ["totalUsers", "total_users_distinct"],
      ["newUsers", "new_users_distinct"],
      ["activeUsers", "active_users_distinct"],
    ],
    limit: 25,
  },
  {
    table: "ga_source_medium_day",
    dimension: "sessionSourceMedium",
    textColumn: "source_medium",
    metrics: [
      ["sessions", "sessions"],
      ["engagedSessions", "engaged_sessions"],
      ["keyEvents", "key_events"],
      ["totalUsers", "total_users_distinct"],
    ],
    limit: 50,
  },
  {
    table: "ga_country_day",
    dimension: "country",
    textColumn: "country_name",
    metrics: [
      ["sessions", "sessions"],
      ["keyEvents", "key_events"],
      ["totalUsers", "total_users_distinct"],
    ],
    limit: 25,
  },
  {
    table: "ga_page_title_day",
    dimension: "pageTitle",
    textColumn: "page_title",
    metrics: [
      ["screenPageViews", "screen_page_views"],
      ["sessions", "sessions"],
      ["keyEvents", "key_events"],
      ["totalUsers", "total_users_distinct"],
    ],
    limit: 50,
  },
  {
    table: "ga_event_day",
    dimension: "eventName",
    textColumn: "event_name",
    metrics: [
      ["eventCount", "event_count"],
      ["keyEvents", "key_events"],
      ["totalUsers", "total_users_distinct"],
    ],
    limit: 25,
  },
];

export function runReportUrl(propertyId: string): string {
  return `${BASE}/properties/${encodeURIComponent(propertyId)}:runReport`;
}

export function totalsRequest(day: string): Record<string, unknown> {
  return {
    dateRanges: [{ startDate: day, endDate: day }],
    metrics: TOTAL_METRICS.map(([name]) => ({ name })),
    returnPropertyQuota: true,
  };
}

export function detailRequest(spec: DetailSpec, day: string): Record<string, unknown> {
  return {
    dateRanges: [{ startDate: day, endDate: day }],
    dimensions: [{ name: spec.dimension }],
    metrics: spec.metrics.map(([name]) => ({ name })),
    orderBys: [{ metric: { metricName: spec.metrics[0][0] }, desc: true }, { dimension: { dimensionName: spec.dimension } }],
    limit: spec.limit,
    returnPropertyQuota: true,
  };
}

/** Metric values by name (GA returns them in request order, as strings). */
function metricMap(report: Ga4Report, values: { value?: string }[] | undefined): Map<string, number> {
  const out = new Map<string, number>();
  (report.metricHeaders ?? []).forEach((h, i) => {
    if (h.name) out.set(h.name, int(values?.[i]?.value));
  });
  return out;
}

export function parseTotals(report: Ga4Report, day: string): TotalsRow {
  const m = metricMap(report, report.rows?.[0]?.metricValues);
  const row: TotalsRow = { day };
  for (const [name, col] of TOTAL_METRICS) row[col] = m.get(name) ?? 0;
  const f = reportFlags(report);
  row.sampled = !!f.sampled;
  row.thresholded = !!f.thresholded;
  return row;
}

export function parseDetail(spec: DetailSpec, report: Ga4Report, day: string): FactRow[] {
  const rows: FactRow[] = [];
  const seen = new Set<string>();
  for (const r of report.rows ?? []) {
    const text = r.dimensionValues?.[0]?.value;
    if (!text || seen.has(text)) continue;
    seen.add(text);
    const m = metricMap(report, r.metricValues);
    const row: FactRow = { day, [spec.textColumn]: text };
    for (const [name, col] of spec.metrics) row[col] = m.get(name) ?? 0;
    rows.push(row);
  }
  const main = spec.metrics[0][1];
  rows.sort((a, b) => (b[main] as number) - (a[main] as number) || cmpText(a[spec.textColumn], b[spec.textColumn]));
  return rows.slice(0, spec.limit);
}

const cmpText = (a: unknown, b: unknown) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0);

function reportFlags(report: Ga4Report): QualityFlags {
  const md = report.metadata ?? {};
  return {
    sampled: Array.isArray(md.samplingMetadatas) && md.samplingMetadatas.length > 0,
    thresholded: md.subjectToThresholding === true,
    otherRow: md.dataLossFromOtherRow === true || (report.rows ?? []).some((r) => r.dimensionValues?.[0]?.value === "(other)"),
  };
}

/**
 * A runReport answer with data carries metricHeaders; without them every metric
 * would read 0, and rowCount > 0 without rows would drop real data: both are an
 * unexpected shape, never a zero day (Phase C re-review).
 *
 * The one answer without metricHeaders that is fine is a day with nothing
 * recorded: GA then sends only `kind` (and metadata / quota), no headers, no
 * rows, no rowCount (seen in production, 2026-12: quiet properties failed every
 * night). It must be a runReport answer and claim no rows at all; it reads as
 * zeros.
 */
export function assertGa4Shape(r: Ga4Report): void {
  if (!r || !Array.isArray(r.metricHeaders)) {
    if (isEmptyDayAnswer(r)) return;
    throw new UnexpectedShapeError("GA4", "runReport without metricHeaders");
  }
  if ((r.rowCount ?? 0) > 0 && !Array.isArray(r.rows)) throw new UnexpectedShapeError("GA4", `rowCount ${r.rowCount} but no rows`);
}

function isEmptyDayAnswer(r: Ga4Report | null | undefined): boolean {
  return !!r && r.kind === "analyticsData#runReport" && r.metricHeaders === undefined && r.rows === undefined && (r.rowCount ?? 0) === 0;
}

export async function fetchDay(source: SourceRow, day: string, login: FetchLogin): Promise<FetchDayResult> {
  assertDay(day);
  if (source.kind !== "GOOGLE_GA") throw new Error(`ga4 fetcher got a ${source.kind} source`);
  const propertyId = source.externalId;
  const session = new FetchSession(source, login);
  const url = runReportUrl(propertyId);

  const report = async (body: Record<string, unknown>): Promise<Ga4Report> => {
    await rateLimiter.acquireGa4Property(propertyId);
    const r = await session.call("ga4", (l) => googleJson<Ga4Report>("GA4", l, url, { body }));
    rateLimiter.noteGa4Quota(propertyId, r.propertyQuota);
    assertGa4Shape(r);
    return r;
  };

  const totalsReport = await report(totalsRequest(day));
  const totals = [parseTotals(totalsReport, day)];
  const flags = reportFlags(totalsReport);
  const loads: TableLoad[] = [];
  for (const spec of GA4_DETAIL) {
    const r = await report(detailRequest(spec, day));
    const f = reportFlags(r);
    flags.sampled ||= f.sampled;
    flags.thresholded ||= f.thresholded;
    flags.otherRow ||= f.otherRow;
    loads.push({ table: spec.table, rows: parseDetail(spec, r, day), totals });
  }
  const [main, ...also] = loads;
  return { table: main.table, rows: main.rows, totals, flags, also };
}

// Live GA4 reports for agents (agent workbench W2 Task 4): one runReport, any metrics and dimensions.
export interface Ga4LiveParams {
  startDate: string;
  endDate: string;
  metrics: string[];
  dimensions: string[];
  filter?: { dimension: string; matchType: "EXACT" | "CONTAINS" | "BEGINS_WITH" | "ENDS_WITH" | "FULL_REGEXP"; value: string };
  orderBy?: { field: string; desc: boolean };
  limit: number;
  offset: number;
}

export interface Ga4LiveResult {
  rows: Record<string, string | number>[];
  rowCount: number;
  sampled: boolean;
  thresholded: boolean;
}

/** The request body for a live report (exported for the parameter tests). */
export function ga4LiveRequest(p: Ga4LiveParams): Record<string, unknown> {
  const order = p.orderBy ?? { field: p.metrics[0], desc: true };
  const orderBys = [
    p.metrics.includes(order.field)
      ? { metric: { metricName: order.field }, desc: order.desc }
      : { dimension: { dimensionName: order.field }, desc: order.desc },
  ];
  return {
    dateRanges: [{ startDate: p.startDate, endDate: p.endDate }],
    metrics: p.metrics.map((name) => ({ name })),
    dimensions: p.dimensions.map((name) => ({ name })),
    ...(p.filter
      ? { dimensionFilter: { filter: { fieldName: p.filter.dimension, stringFilter: { matchType: p.filter.matchType, value: p.filter.value } } } }
      : {}),
    orderBys,
    limit: p.limit,
    offset: p.offset,
    returnPropertyQuota: true,
  };
}

export async function ga4LiveReport(source: SourceRow, login: FetchLogin, p: Ga4LiveParams): Promise<Ga4LiveResult> {
  if (source.kind !== "GOOGLE_GA") throw new Error(`ga4 live report got a ${source.kind} source`);
  const propertyId = source.externalId;
  const session = new FetchSession(source, login);
  const url = runReportUrl(propertyId);
  const body = ga4LiveRequest(p);
  await rateLimiter.acquireGa4Property(propertyId);
  const r = await session.call("ga4", (l) => googleJson<Ga4Report>("GA4", l, url, { body }));
  rateLimiter.noteGa4Quota(propertyId, r.propertyQuota);
  assertGa4Shape(r);
  const dims = (r.dimensionHeaders ?? []).map((h) => h.name ?? "");
  const mets = (r.metricHeaders ?? []).map((h) => h.name ?? "");
  const rows = (r.rows ?? []).map((row) => {
    const out: Record<string, string | number> = {};
    dims.forEach((d, i) => {
      out[d] = String(row.dimensionValues?.[i]?.value ?? "");
    });
    mets.forEach((m, i) => {
      const n = Number(row.metricValues?.[i]?.value);
      out[m] = Number.isFinite(n) ? n : 0;
    });
    return out;
  });
  const f = reportFlags(r);
  return { rows, rowCount: r.rowCount ?? rows.length, sampled: !!f.sampled, thresholded: !!f.thresholded };
}
