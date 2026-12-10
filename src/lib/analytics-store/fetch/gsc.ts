// Search Console fetcher (analytics store design §4.3, §5; parity spec §6.4).
//
// Two Search Analytics requests per source and day, both pinned to
// `type = web` and `dataState = final`, one day each:
//   - totals: no dimensions (property totals, anonymized queries included),
//     stored in analytics_agg.gsc_day. Never the sum of the capped detail.
//   - detail: dimensions query × page, `rowLimit = 1000`, capped to the top 250
//     ordered by clicks desc, impressions desc, query text, page text, so a
//     re-pull of unchanged data is identical (Jom's decision: top 250 per day).
// Position is stored as position × impressions (average = Σ / Σ impressions).
import type { FactRow, TotalsRow } from "../load";
import { googleJson } from "./google-http";
import { FetchSession } from "./session";
import { UnexpectedShapeError, assertDay, int, num, type FetchDayResult, type FetchLogin, type SourceRow } from "./types";

export const GSC_DETAIL_ROW_LIMIT = 1000;
export const GSC_TOP_N = 250;
const BASE = "https://www.googleapis.com/webmasters/v3";

export interface GscRow {
  keys?: string[];
  clicks?: number;
  impressions?: number;
  ctr?: number;
  position?: number;
}

interface GscResponse {
  rows?: GscRow[];
  responseAggregationType?: string;
}

/** The request bodies for one day (exported for the parameter tests). */
export function gscRequests(day: string): { totals: Record<string, unknown>; detail: Record<string, unknown> } {
  const common = { startDate: day, endDate: day, type: "web", dataState: "final" };
  return {
    totals: { ...common },
    detail: { ...common, dimensions: ["query", "page"], rowLimit: GSC_DETAIL_ROW_LIMIT, startRow: 0 },
  };
}

export function queryUrl(siteUrl: string): string {
  return `${BASE}/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`;
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The deterministic top N: clicks desc, impressions desc, query text, page text. */
export function capGscRows(rows: GscRow[], day: string, n = GSC_TOP_N): FactRow[] {
  const parsed = rows
    .filter((r) => Array.isArray(r.keys) && r.keys.length === 2 && r.keys[0] && r.keys[1])
    .map((r) => {
      const impressions = int(r.impressions);
      return {
        day,
        query_text: String(r.keys![0]),
        page_url: String(r.keys![1]),
        clicks: int(r.clicks),
        impressions,
        position_x_impr: num(r.position) * impressions,
      };
    });
  parsed.sort(
    (a, b) =>
      b.clicks - a.clicks || b.impressions - a.impressions || cmp(a.query_text, b.query_text) || cmp(a.page_url, b.page_url),
  );
  // The API never repeats a query × page pair; keep the first if it ever does.
  const seen = new Set<string>();
  const out: FactRow[] = [];
  for (const r of parsed) {
    const k = `${r.query_text}\u0000${r.page_url}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(r);
    if (out.length === n) break;
  }
  return out;
}

export function gscTotals(rows: GscRow[] | undefined, day: string): TotalsRow {
  const r = rows?.[0];
  const impressions = int(r?.impressions);
  return { day, clicks: int(r?.clicks), impressions, position_x_impr: num(r?.position) * impressions };
}

/**
 * Search Analytics always answers with responseAggregationType; a day with no
 * traffic omits `rows` but keeps it, and loads as explicit zeros. Neither
 * `rows` nor responseAggregationType is an unexpected shape, not a zero day
 * (Phase C re-review).
 */
export function assertGscShape(r: GscResponse): GscResponse {
  if (!r || (!Array.isArray(r.rows) && typeof r.responseAggregationType !== "string")) {
    throw new UnexpectedShapeError("Search Console", "searchAnalytics.query answer with neither rows nor responseAggregationType");
  }
  return r;
}

export async function fetchDay(source: SourceRow, day: string, login: FetchLogin): Promise<FetchDayResult> {
  assertDay(day);
  if (source.kind !== "GOOGLE_GSC") throw new Error(`gsc fetcher got a ${source.kind} source`);
  const session = new FetchSession(source, login);
  const url = queryUrl(source.externalId);
  const req = gscRequests(day);
  const totals = assertGscShape(await session.call("gsc", (l) => googleJson<GscResponse>("Search Console", l, url, { body: req.totals })));
  const detail = assertGscShape(await session.call("gsc", (l) => googleJson<GscResponse>("Search Console", l, url, { body: req.detail })));
  return {
    table: "gsc_query_page_day",
    rows: capGscRows(detail.rows ?? [], day),
    totals: [gscTotals(totals.rows, day)],
    // dataState=final: the day is final once Google returns it (it lags 2–3 days).
    flags: { dataFinal: true },
  };
}

// Live Search Console queries for agents (agent workbench W2 Task 3): one request, any dimensions.
export const GSC_LIVE_DIMENSIONS = ["query", "page", "country", "device", "date", "searchAppearance"] as const;
export type GscDimension = (typeof GSC_LIVE_DIMENSIONS)[number];

export interface GscLiveParams {
  startDate: string;
  endDate: string;
  dimensions: GscDimension[];
  filters: {
    dimension: Exclude<GscDimension, "date">;
    operator: "contains" | "equals" | "notContains" | "notEquals" | "includingRegex" | "excludingRegex";
    expression: string;
  }[];
  searchType: "web" | "image" | "video" | "news" | "discover" | "googleNews";
  dataState: "final" | "all";
  rowLimit: number;
  startRow: number;
}

export type GscLiveRow = Partial<Record<GscDimension, string>> & {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
};

/** The request body for a live query (exported for the parameter tests). */
export function gscLiveRequest(p: GscLiveParams): Record<string, unknown> {
  return {
    startDate: p.startDate,
    endDate: p.endDate,
    dimensions: p.dimensions,
    type: p.searchType,
    dataState: p.dataState,
    rowLimit: p.rowLimit,
    startRow: p.startRow,
    ...(p.filters.length ? { dimensionFilterGroups: [{ groupType: "and", filters: p.filters }] } : {}),
  };
}

export async function gscLiveQuery(source: SourceRow, login: FetchLogin, p: GscLiveParams): Promise<GscLiveRow[]> {
  if (source.kind !== "GOOGLE_GSC") throw new Error(`gsc live query got a ${source.kind} source`);
  const session = new FetchSession(source, login);
  const url = queryUrl(source.externalId);
  const body = gscLiveRequest(p);
  const res = assertGscShape(await session.call("gsc", (l) => googleJson<GscResponse>("Search Console", l, url, { body })));
  return (res.rows ?? []).map((r) => {
    const row: GscLiveRow = {
      clicks: int(r.clicks),
      impressions: int(r.impressions),
      ctr: Math.round(num(r.ctr) * 10000) / 10000,
      position: Math.round(num(r.position) * 10) / 10,
    };
    p.dimensions.forEach((d, i) => {
      row[d] = String(r.keys?.[i] ?? "");
    });
    return row;
  });
}
