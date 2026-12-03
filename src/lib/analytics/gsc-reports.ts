// Single-client Search Console reports (striking distance, branded split,
// keyword movement, CTR outliers, cannibalization), computed in TS from the
// client's per (query, page) totals for the current and prior window.
// Thresholds are the same as the inherited GSC tab (.claude/rules/analytics.md).
import { normalizeBingSiteUrl } from "@/lib/bing/api";
import { CTR_OUTLIER_RATIO, expectedCtrForPosition } from "./ctr-curve";
import type {
  BrandedSplit,
  CannibalQuery,
  CtrOutlierRow,
  KeywordMovement,
  StrikingKeywordRow,
} from "./detailed-types";

/** One (query, page) pair summed over each window. posx = Σ position × impressions. */
export type QueryPageTotals = {
  query: string;
  page: string;
  clicks: number;
  impressions: number;
  posx: number;
  clicksPrior: number;
  impressionsPrior: number;
  posxPrior: number;
};

const MIN_CANNIBAL_PAGE_IMPRESSIONS = 10;
const CANNIBAL_MAX_POSITION = 20;
const MIN_CANNIBAL_QUERY_IMPRESSIONS = 30;
const CANNIBAL_QUERY_LIMIT = 15;
const CANNIBAL_PAGE_LIMIT = 5;
const MIN_CTR_IMPRESSIONS = 50;
const CTR_OUTLIER_LIMIT = 20;
const MIN_MOVEMENT_IMPRESSIONS = 10;
const MOVEMENT_POS_DELTA = 3;
const MIN_STRIKING_IMPRESSIONS = 10;
const STRIKING_LIMIT = 30;

const BRAND_STOPWORDS = new Set([
  "the", "and", "of", "for", "llc", "inc", "co", "corp", "ltd", "group",
  "company", "services", "service", "solutions", "agency", "studio", "studios",
]);

/** Lowercased brand-match patterns from a business name + website: brand phrase, lead token, domain label. */
export function deriveBrandTerms(businessName: string | null, website: string | null): string[] {
  const terms = new Set<string>();
  const tokens = (businessName ?? "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !BRAND_STOPWORDS.has(t));
  if (tokens.length > 0) {
    terms.add(tokens.join(" "));
    terms.add(tokens[0]);
  }
  const host = normalizeBingSiteUrl(website);
  if (host) {
    try {
      const label = new URL(host).host.replace(/^www\./, "").split(".")[0];
      if (label && label.length >= 3) terms.add(label);
    } catch {
      /* unparseable: skip the domain label */
    }
  }
  return Array.from(terms);
}

type Agg = { clicks: number; impressions: number; posx: number };
const pos = (a: Agg) => (a.impressions > 0 ? a.posx / a.impressions : 0);

type QueryAgg = { query: string; cur: Agg; pri: Agg; pages: Map<string, number> };

function byQuery(rows: QueryPageTotals[]): QueryAgg[] {
  const m = new Map<string, QueryAgg>();
  for (const r of rows) {
    let q = m.get(r.query);
    if (!q) {
      q = { query: r.query, cur: { clicks: 0, impressions: 0, posx: 0 }, pri: { clicks: 0, impressions: 0, posx: 0 }, pages: new Map() };
      m.set(r.query, q);
    }
    q.cur.clicks += r.clicks;
    q.cur.impressions += r.impressions;
    q.cur.posx += r.posx;
    q.pri.clicks += r.clicksPrior;
    q.pri.impressions += r.impressionsPrior;
    q.pri.posx += r.posxPrior;
    if (r.impressions > 0) q.pages.set(r.page, (q.pages.get(r.page) ?? 0) + r.impressions);
  }
  return [...m.values()];
}

function dominantPage(q: QueryAgg): string {
  let best = "(unknown)";
  let n = -1;
  for (const [page, impr] of q.pages) if (impr > n) [best, n] = [page, impr];
  return best;
}

/** Bucket per-query current + prior impressions/positions into gained / lost / improved / declined. */
export function bucketKeywordMovement(
  rows: { query: string; curImpr: number; priImpr: number; curPos: number; priPos: number }[]
): KeywordMovement {
  type Item = { query: string; impressions: number; position: number; positionPrior: number | null };
  const gained: Item[] = [];
  const lost: Item[] = [];
  const improved: Item[] = [];
  const declined: Item[] = [];
  let positionsGained = 0;
  let positionsLost = 0;
  const floor = MIN_MOVEMENT_IMPRESSIONS;
  for (const r of rows) {
    if (r.priImpr === 0 && r.curImpr >= floor) {
      gained.push({ query: r.query, impressions: r.curImpr, position: r.curPos, positionPrior: null });
    } else if (r.curImpr === 0 && r.priImpr >= floor) {
      lost.push({ query: r.query, impressions: r.priImpr, position: 0, positionPrior: r.priPos });
    } else if (r.curImpr >= floor && r.priImpr >= floor) {
      const delta = r.priPos - r.curPos; // positive = improved
      if (delta >= MOVEMENT_POS_DELTA) {
        improved.push({ query: r.query, impressions: r.curImpr, position: r.curPos, positionPrior: r.priPos });
        positionsGained += delta;
      } else if (-delta >= MOVEMENT_POS_DELTA) {
        declined.push({ query: r.query, impressions: r.curImpr, position: r.curPos, positionPrior: r.priPos });
        positionsLost += -delta;
      }
    }
  }
  improved.sort((a, b) => b.positionPrior! - b.position - (a.positionPrior! - a.position));
  declined.sort((a, b) => a.positionPrior! - a.position - (b.positionPrior! - b.position));
  gained.sort((a, b) => b.impressions - a.impressions);
  lost.sort((a, b) => b.impressions - a.impressions);
  return {
    counts: {
      gained: gained.length,
      lost: lost.length,
      improved: improved.length,
      declined: declined.length,
      positionsGained: Math.round(positionsGained),
      positionsLost: Math.round(positionsLost),
    },
    improved: improved.slice(0, 10),
    declined: declined.slice(0, 10),
    gained: gained.slice(0, 10),
    lost: lost.slice(0, 10),
  };
}

export type GscReports = {
  strikingKeywords: StrikingKeywordRow[];
  brandedSplit: BrandedSplit | null;
  keywordMovement: KeywordMovement;
  ctrOutliers: CtrOutlierRow[];
  cannibalization: CannibalQuery[];
};

export function buildGscReports(rows: QueryPageTotals[], brandTerms: string[]): GscReports {
  const queries = byQuery(rows.filter((r) => r.query !== ""));

  const strikingKeywords = queries
    .filter((q) => {
      const p = pos(q.cur);
      return p >= 4 && p <= 20 && q.cur.impressions >= MIN_STRIKING_IMPRESSIONS;
    })
    .sort((a, b) => b.cur.impressions - a.cur.impressions)
    .slice(0, STRIKING_LIMIT)
    .map((q) => ({
      query: q.query,
      page: dominantPage(q),
      clicks: q.cur.clicks,
      impressions: q.cur.impressions,
      ctr: q.cur.impressions > 0 ? q.cur.clicks / q.cur.impressions : 0,
      position: pos(q.cur),
      positionPrior: q.pri.impressions > 0 ? pos(q.pri) : null,
    }));

  let brandedSplit: BrandedSplit | null = null;
  if (brandTerms.length > 0) {
    const zero = () => ({ clicks: 0, impressions: 0 });
    const s = { branded: zero(), nonBranded: zero(), priorBranded: zero(), priorNonBranded: zero() };
    for (const q of queries) {
      const lower = q.query.toLowerCase();
      const br = brandTerms.some((t) => lower.includes(t));
      const cur = br ? s.branded : s.nonBranded;
      const pri = br ? s.priorBranded : s.priorNonBranded;
      cur.clicks += q.cur.clicks;
      cur.impressions += q.cur.impressions;
      pri.clicks += q.pri.clicks;
      pri.impressions += q.pri.impressions;
    }
    brandedSplit = { ...s, brandTerms };
  }

  const keywordMovement = bucketKeywordMovement(
    queries.map((q) => ({
      query: q.query,
      curImpr: q.cur.impressions,
      priImpr: q.pri.impressions,
      curPos: pos(q.cur),
      priPos: pos(q.pri),
    }))
  );

  const ctrOutliers = queries
    .filter((q) => {
      const p = pos(q.cur);
      return p > 0 && p <= 10 && q.cur.impressions >= MIN_CTR_IMPRESSIONS;
    })
    .map((q) => {
      const ctr = q.cur.clicks / q.cur.impressions;
      const position = pos(q.cur);
      const expectedCtr = expectedCtrForPosition(position);
      return {
        query: q.query,
        page: dominantPage(q),
        impressions: q.cur.impressions,
        clicks: q.cur.clicks,
        ctr,
        expectedCtr,
        position,
        clickUpside: Math.max(0, Math.round(q.cur.impressions * (expectedCtr - ctr))),
      };
    })
    .filter((o) => o.ctr <= o.expectedCtr * CTR_OUTLIER_RATIO && o.clickUpside >= 1)
    .sort((a, b) => b.clickUpside - a.clickUpside)
    .slice(0, CTR_OUTLIER_LIMIT);

  const competing = new Map<string, { page: string; impressions: number; clicks: number; position: number }[]>();
  for (const r of rows) {
    if (!r.query || !r.page || r.impressions < MIN_CANNIBAL_PAGE_IMPRESSIONS) continue;
    const position = r.posx / r.impressions;
    if (position > CANNIBAL_MAX_POSITION) continue;
    const arr = competing.get(r.query) ?? [];
    arr.push({ page: r.page, impressions: r.impressions, clicks: r.clicks, position });
    competing.set(r.query, arr);
  }
  const cannibalization = [...competing.entries()]
    .map(([query, pages]) => {
      pages.sort((a, b) => b.impressions - a.impressions);
      return {
        query,
        totalImpressions: pages.reduce((s, p) => s + p.impressions, 0),
        totalClicks: pages.reduce((s, p) => s + p.clicks, 0),
        pageCount: pages.length,
        pages: pages.slice(0, CANNIBAL_PAGE_LIMIT),
      };
    })
    .filter((q) => q.pageCount >= 2 && q.totalImpressions >= MIN_CANNIBAL_QUERY_IMPRESSIONS)
    .sort((a, b) => b.totalImpressions - a.totalImpressions)
    .slice(0, CANNIBAL_QUERY_LIMIT);

  return { strikingKeywords, brandedSplit, keywordMovement, ctrOutliers, cannibalization };
}
