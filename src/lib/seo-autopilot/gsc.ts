// SEO Autopilot detection over the analytics store (analytics_api.gsc_query_page_day,
// read-only, scoped to one client's active GSC sources). SQL pulls
// per-page / per-query sums; grouping, URL-variant merging and thresholds run
// in TypeScript (pure helpers, unit-tested).
import { CTR_OUTLIER_RATIO, expectedCtrForPosition } from "@/lib/analytics/ctr-curve";
import { gscQuery, type GscScope } from "./gsc-store";
import { normalizePageUrl } from "./urls";
import {
  CTR_MAX_POSITION,
  CTR_MIN_IMPRESSIONS,
  CTR_WINDOW_DAYS,
  DECAY_DROP,
  DECAY_LOST_QUERIES,
  DECAY_MIN_MONTHS_FOR_YOY,
  DECAY_MIN_PRIOR_CLICKS,
  SCHEMA_TOP_PAGES,
} from "./constants";

const DAY = 86_400_000;
const FROM = `FROM analytics_api.gsc_query_page_day`;
const SCOPE = `client_key = $1 AND source_id = ANY($2::int[])`;
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const num = (v: unknown) => (v == null ? 0 : Number(v));
const addMonths = (d: Date, n: number) => {
  const x = new Date(d);
  x.setUTCMonth(x.getUTCMonth() + n);
  return x;
};
const startOfDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

// ─── CTR outliers ───────────────────────────────────────────────────────────

export type CtrQuery = {
  query: string;
  impressions: number;
  clicks: number;
  ctr: number;
  position: number;
  expectedCtr: number;
  clickUpside: number;
};
export type CtrPage = { pageUrl: string; pageUrlRaw: string; topQuery: string; queries: CtrQuery[]; clickUpside: number };

type CtrRow = { page: string; query: string; impressions: unknown; clicks: unknown; position: unknown };

export function groupCtrRows(rows: CtrRow[]): CtrPage[] {
  const pages = new Map<string, { raw: Map<string, number>; queries: CtrQuery[] }>();
  for (const r of rows) {
    const impressions = num(r.impressions);
    const clicks = num(r.clicks);
    const position = num(r.position);
    if (impressions < CTR_MIN_IMPRESSIONS || position > CTR_MAX_POSITION || position <= 0) continue;
    const ctr = clicks / impressions;
    const expectedCtr = expectedCtrForPosition(position);
    if (ctr > expectedCtr * CTR_OUTLIER_RATIO) continue;
    const clickUpside = Math.max(0, Math.round(impressions * (expectedCtr - ctr)));
    if (clickUpside < 1) continue;
    const key = normalizePageUrl(r.page);
    const p = pages.get(key) ?? { raw: new Map<string, number>(), queries: [] as CtrQuery[] };
    p.raw.set(r.page, (p.raw.get(r.page) ?? 0) + impressions);
    p.queries.push({ query: r.query, impressions, clicks, ctr, position, expectedCtr, clickUpside });
    pages.set(key, p);
  }
  return [...pages.entries()]
    .map(([pageUrl, p]) => {
      const queries = p.queries.sort((a, b) => b.clickUpside - a.clickUpside);
      const pageUrlRaw = [...p.raw.entries()].sort((a, b) => b[1] - a[1])[0][0];
      return { pageUrl, pageUrlRaw, topQuery: queries[0].query, queries, clickUpside: queries.reduce((s, q) => s + q.clickUpside, 0) };
    })
    .sort((a, b) => b.clickUpside - a.clickUpside);
}

export async function fetchCtrOutlierPages(scope: GscScope, now = new Date()): Promise<CtrPage[]> {
  const end = startOfDay(now);
  const start = new Date(end.getTime() - CTR_WINDOW_DAYS * DAY);
  const rows = await gscQuery<CtrRow>(
    scope,
    `SELECT page_url AS page, query_text AS query,
            SUM(impressions) AS impressions,
            SUM(clicks) AS clicks,
            SUM(position_x_impr)::float / NULLIF(SUM(impressions), 0) AS position
       ${FROM}
      WHERE ${SCOPE} AND day >= $3::date AND day < $4::date
        AND page_url IS NOT NULL AND page_url <> '' AND query_text IS NOT NULL AND query_text <> ''
      GROUP BY page_url, query_text
     HAVING SUM(impressions) >= $5`,
    [ymd(start), ymd(end), CTR_MIN_IMPRESSIONS]
  );
  return groupCtrRows(rows);
}

// ─── Decay ──────────────────────────────────────────────────────────────────

export type LostQuery = {
  query: string;
  clicksNow: number;
  clicksPrior: number;
  positionNow: number | null;
  positionPrior: number | null;
};
export type DecayPage = {
  pageUrl: string;
  pageUrlRaw: string;
  clicksNow: number;
  clicksPrior: number;
  dropPct: number;
  noYearAgoData: boolean;
  lostQueries: LostQuery[];
};

/** Pure: merge URL variants, keep pages that dropped ≥ DECAY_DROP over the floor. */
export function pickDecayPages(
  rows: { page: string; clicksNow: number; clicksPrior: number }[],
  noYearAgoData: boolean
): (DecayPage & { variants: string[] })[] {
  const merged = new Map<string, { now: number; prior: number; variants: Map<string, number> }>();
  for (const r of rows) {
    const key = normalizePageUrl(r.page);
    const m = merged.get(key) ?? { now: 0, prior: 0, variants: new Map() };
    m.now += r.clicksNow;
    m.prior += r.clicksPrior;
    m.variants.set(r.page, (m.variants.get(r.page) ?? 0) + r.clicksPrior);
    merged.set(key, m);
  }
  const out: (DecayPage & { variants: string[] })[] = [];
  for (const [pageUrl, m] of merged) {
    if (m.prior < DECAY_MIN_PRIOR_CLICKS) continue;
    const dropPct = (m.prior - m.now) / m.prior;
    if (dropPct < DECAY_DROP) continue;
    const variants = [...m.variants.entries()].sort((a, b) => b[1] - a[1]).map(([v]) => v);
    out.push({
      pageUrl,
      pageUrlRaw: variants[0],
      clicksNow: m.now,
      clicksPrior: m.prior,
      dropPct,
      noYearAgoData,
      lostQueries: [],
      variants,
    });
  }
  return out.sort((a, b) => b.clicksPrior - b.clicksNow - (a.clicksPrior - a.clicksNow));
}

/**
 * shortHistory: the store's history for this scope doesn't reach back to the start of the earlier
 * comparison window (the store backfills 60 days on link, so roughly the first 6 months of a new
 * client). Decay is skipped then rather than compared against an empty window.
 */
export type DecayResult = { pages: DecayPage[]; shortHistory: boolean };

export async function fetchDecayPages(scope: GscScope, now = new Date()): Promise<DecayResult> {
  const [hist] = await gscQuery<{ first: string | Date | null }>(
    scope,
    `SELECT MIN(day)::text AS first ${FROM} WHERE ${SCOPE}`,
    []
  );
  if (!hist?.first) return { pages: [], shortHistory: false };
  const first = typeof hist.first === "string" ? hist.first.slice(0, 10) : ymd(hist.first);
  const curEnd = startOfDay(now);
  const curStart = addMonths(curEnd, -3);
  const months = (curEnd.getTime() - new Date(first).getTime()) / (30.44 * DAY);
  const noYearAgoData = months < DECAY_MIN_MONTHS_FOR_YOY;
  const priorStart = noYearAgoData ? addMonths(curStart, -3) : addMonths(curStart, -12);
  const priorEnd = noYearAgoData ? curStart : addMonths(curEnd, -12);
  if (first > ymd(priorStart)) return { pages: [], shortHistory: true };

  const rows = await gscQuery<{ page: string; clicks_now: unknown; clicks_prior: unknown }>(
    scope,
    `SELECT page_url AS page,
            SUM(CASE WHEN day >= $3::date AND day < $4::date THEN clicks ELSE 0 END) AS clicks_now,
            SUM(CASE WHEN day >= $5::date AND day < $6::date THEN clicks ELSE 0 END) AS clicks_prior
       ${FROM}
      WHERE ${SCOPE} AND page_url IS NOT NULL AND page_url <> ''
        AND ((day >= $3::date AND day < $4::date) OR (day >= $5::date AND day < $6::date))
      GROUP BY page_url`,
    [ymd(curStart), ymd(curEnd), ymd(priorStart), ymd(priorEnd)]
  );
  const picked = pickDecayPages(
    rows.map((r) => ({ page: r.page, clicksNow: num(r.clicks_now), clicksPrior: num(r.clicks_prior) })),
    noYearAgoData
  ).slice(0, 10);
  if (picked.length === 0) return { pages: [], shortHistory: false };

  const lost = await gscQuery<{
    page: string;
    query: string;
    clicks_now: unknown;
    clicks_prior: unknown;
    pos_now: unknown;
    pos_prior: unknown;
  }>(
    scope,
    `SELECT page_url AS page, query_text AS query,
            SUM(CASE WHEN day >= $3::date AND day < $4::date THEN clicks ELSE 0 END) AS clicks_now,
            SUM(CASE WHEN day >= $5::date AND day < $6::date THEN clicks ELSE 0 END) AS clicks_prior,
            SUM(CASE WHEN day >= $3::date AND day < $4::date THEN position_x_impr END)::float
              / NULLIF(SUM(CASE WHEN day >= $3::date AND day < $4::date THEN impressions END), 0) AS pos_now,
            SUM(CASE WHEN day >= $5::date AND day < $6::date THEN position_x_impr END)::float
              / NULLIF(SUM(CASE WHEN day >= $5::date AND day < $6::date THEN impressions END), 0) AS pos_prior
       ${FROM}
      WHERE ${SCOPE} AND page_url = ANY($7::text[]) AND query_text IS NOT NULL AND query_text <> ''
        AND ((day >= $3::date AND day < $4::date) OR (day >= $5::date AND day < $6::date))
      GROUP BY page_url, query_text`,
    [ymd(curStart), ymd(curEnd), ymd(priorStart), ymd(priorEnd), picked.flatMap((p) => p.variants)]
  );
  const byPage = new Map<string, LostQuery[]>();
  for (const r of lost) {
    const clicksNow = num(r.clicks_now);
    const clicksPrior = num(r.clicks_prior);
    if (clicksPrior <= clicksNow) continue;
    const key = normalizePageUrl(r.page);
    const list = byPage.get(key) ?? [];
    list.push({
      query: r.query,
      clicksNow,
      clicksPrior,
      positionNow: r.pos_now == null ? null : Math.round(num(r.pos_now) * 10) / 10,
      positionPrior: r.pos_prior == null ? null : Math.round(num(r.pos_prior) * 10) / 10,
    });
    byPage.set(key, list);
  }
  const pages = picked.map((p) => ({
    pageUrl: p.pageUrl,
    pageUrlRaw: p.pageUrlRaw,
    clicksNow: p.clicksNow,
    clicksPrior: p.clicksPrior,
    dropPct: p.dropPct,
    noYearAgoData: p.noYearAgoData,
    lostQueries: (byPage.get(p.pageUrl) ?? [])
      .sort((a, b) => b.clicksPrior - b.clicksNow - (a.clicksPrior - a.clicksNow))
      .slice(0, DECAY_LOST_QUERIES),
  }));
  return { pages, shortHistory: false };
}

// ─── Page metrics (baseline / result) + top pages (schema audit) ─────────────

export type PageMetrics = { clicks: number; impressions: number; ctr: number; position: number };

export async function fetchPageMetrics(
  scope: GscScope,
  pageUrl: string,
  from: Date,
  to: Date,
  query?: string | null
): Promise<PageMetrics> {
  const target = normalizePageUrl(pageUrl);
  let path = "/";
  try {
    path = new URL(target).pathname;
  } catch {
    /* keep "/" */
  }
  const params: unknown[] = [ymd(from), ymd(to), `%${path === "/" ? "" : path}%`];
  if (query) params.push(query);
  const rows = await gscQuery<{ page: string; clicks: unknown; impressions: unknown; position_x_impr: unknown }>(
    scope,
    `SELECT page_url AS page, SUM(clicks) AS clicks, SUM(impressions) AS impressions,
            SUM(position_x_impr) AS position_x_impr
       ${FROM}
      WHERE ${SCOPE} AND day >= $3::date AND day < $4::date
        AND page_url ILIKE $5 ${query ? "AND lower(query_text) = lower($6)" : ""}
      GROUP BY page_url`,
    params
  );
  let clicks = 0;
  let impressions = 0;
  let posX = 0;
  for (const r of rows) {
    if (normalizePageUrl(r.page) !== target) continue;
    clicks += num(r.clicks);
    impressions += num(r.impressions);
    posX += num(r.position_x_impr);
  }
  return {
    clicks,
    impressions,
    ctr: impressions ? clicks / impressions : 0,
    position: impressions ? Math.round((posX / impressions) * 10) / 10 : 0,
  };
}

export async function fetchTopPages(
  scope: GscScope,
  limit = SCHEMA_TOP_PAGES,
  now = new Date()
): Promise<{ pageUrl: string; pageUrlRaw: string; impressions: number }[]> {
  const end = startOfDay(now);
  const start = new Date(end.getTime() - 90 * DAY);
  const rows = await gscQuery<{ page: string; impressions: unknown }>(
    scope,
    `SELECT page_url AS page, SUM(impressions) AS impressions
       ${FROM}
      WHERE ${SCOPE} AND day >= $3::date AND day < $4::date AND page_url IS NOT NULL AND page_url <> ''
      GROUP BY page_url
      ORDER BY SUM(impressions) DESC
      LIMIT $5`,
    [ymd(start), ymd(end), limit * 3]
  );
  const merged = new Map<string, { raw: string; rawImpr: number; impressions: number }>();
  for (const r of rows) {
    const key = normalizePageUrl(r.page);
    const impr = num(r.impressions);
    const m = merged.get(key);
    if (!m) merged.set(key, { raw: r.page, rawImpr: impr, impressions: impr });
    else {
      m.impressions += impr;
      if (impr > m.rawImpr) {
        m.raw = r.page;
        m.rawImpr = impr;
      }
    }
  }
  return [...merged.entries()]
    .map(([pageUrl, m]) => ({ pageUrl, pageUrlRaw: m.raw, impressions: m.impressions }))
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, limit);
}
