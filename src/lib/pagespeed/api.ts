import type { CwvCategory, CwvMetric, PsiStrategy, SiteHealthData } from "./types";

// Google PageSpeed Insights (Core Web Vitals + Lighthouse) client. Slow API
// (5–20s), so results are cached 12h per (url, strategy). Mobile only for v1.

const CACHE_TTL_MS = 12 * 60 * 60 * 1000;

const globalForPsi = globalThis as unknown as {
  psiCache: Map<string, { at: number; data: SiteHealthData }> | undefined;
};
const cache = (globalForPsi.psiCache ??= new Map());

export function isPageSpeedConfigured(): boolean {
  return !!process.env.PAGESPEED_API_KEY;
}

type AnyObj = Record<string, unknown>;
const obj = (v: unknown): AnyObj | undefined =>
  v && typeof v === "object" ? (v as AnyObj) : undefined;
const numOf = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

/** Map CrUX per-metric category string → our category. */
function fieldCategory(c: unknown): CwvCategory {
  if (c === "FAST") return "good";
  if (c === "AVERAGE") return "ni";
  if (c === "SLOW") return "poor";
  return "none";
}

function byThreshold(value: number, good: number, ni: number): CwvCategory {
  if (value <= good) return "good";
  if (value <= ni) return "ni";
  return "poor";
}

function ensureHttp(raw: string): string {
  const t = raw.trim();
  return /^https?:\/\//i.test(t) ? t : `https://${t}`;
}

function parseField(le: AnyObj | undefined): {
  hasFieldData: boolean;
  overall: CwvCategory;
  metrics: CwvMetric[];
} {
  const metrics: CwvMetric[] = [];
  const m = obj(le?.metrics);
  if (!le || !m || Object.keys(m).length === 0) {
    return { hasFieldData: false, overall: "none", metrics };
  }

  const lcp = obj(m.LARGEST_CONTENTFUL_PAINT_MS);
  if (lcp) {
    const p = numOf(lcp.percentile);
    if (p != null)
      metrics.push({
        key: "LCP",
        label: "Largest Contentful Paint",
        display: `${(p / 1000).toFixed(1)} s`,
        category: fieldCategory(lcp.category),
        source: "field",
      });
  }
  const inp = obj(m.INTERACTION_TO_NEXT_PAINT);
  if (inp) {
    const p = numOf(inp.percentile);
    if (p != null)
      metrics.push({
        key: "INP",
        label: "Interaction to Next Paint",
        display: `${Math.round(p)} ms`,
        category: fieldCategory(inp.category),
        source: "field",
      });
  }
  const cls = obj(m.CUMULATIVE_LAYOUT_SHIFT_SCORE);
  if (cls) {
    const p = numOf(cls.percentile);
    if (p != null)
      metrics.push({
        key: "CLS",
        label: "Cumulative Layout Shift",
        display: (p / 100).toFixed(2),
        category: fieldCategory(cls.category),
        source: "field",
      });
  }

  const overallRaw = le.overall_category;
  const overall =
    overallRaw === "FAST"
      ? "good"
      : overallRaw === "AVERAGE"
        ? "ni"
        : overallRaw === "SLOW"
          ? "poor"
          : "none";

  return { hasFieldData: metrics.length > 0, overall, metrics };
}

function parseLab(audits: AnyObj | undefined): CwvMetric[] {
  if (!audits) return [];
  const metrics: CwvMetric[] = [];

  const lcp = obj(audits["largest-contentful-paint"]);
  if (lcp) {
    const v = numOf(lcp.numericValue);
    if (v != null)
      metrics.push({
        key: "LCP",
        label: "Largest Contentful Paint",
        display: String(lcp.displayValue ?? `${(v / 1000).toFixed(1)} s`),
        category: byThreshold(v, 2500, 4000),
        source: "lab",
      });
  }
  const cls = obj(audits["cumulative-layout-shift"]);
  if (cls) {
    const v = numOf(cls.numericValue);
    if (v != null)
      metrics.push({
        key: "CLS",
        label: "Cumulative Layout Shift",
        display: String(cls.displayValue ?? v.toFixed(2)),
        category: byThreshold(v, 0.1, 0.25),
        source: "lab",
      });
  }
  const tbt = obj(audits["total-blocking-time"]);
  if (tbt) {
    const v = numOf(tbt.numericValue);
    if (v != null)
      metrics.push({
        key: "TBT",
        label: "Total Blocking Time",
        display: String(tbt.displayValue ?? `${Math.round(v)} ms`),
        category: byThreshold(v, 200, 600),
        source: "lab",
      });
  }
  return metrics;
}

/** Fetch + parse PageSpeed Insights for a URL + strategy (mobile/desktop).
 *  Throws on network/HTTP error so the caller can surface a failure state.
 *  Cached 12h per (url, strategy). */
export async function fetchSiteHealth(
  rawUrl: string,
  strategy: PsiStrategy = "mobile"
): Promise<SiteHealthData> {
  const url = ensureHttp(rawUrl);
  const cacheKey = `${url}|${strategy}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.data;

  const key = process.env.PAGESPEED_API_KEY ?? "";
  const endpoint = new URL(
    "https://www.googleapis.com/pagespeedonline/v5/runPagespeed"
  );
  endpoint.searchParams.set("url", url);
  endpoint.searchParams.set("strategy", strategy);
  endpoint.searchParams.set("category", "performance");
  if (key) endpoint.searchParams.set("key", key);

  const res = await fetch(endpoint.toString());
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`PageSpeed ${res.status}: ${body.slice(0, 200) || res.statusText}`);
  }
  const json = (await res.json()) as AnyObj;

  const lighthouse = obj(json.lighthouseResult);
  const perfCat = obj(obj(lighthouse?.categories)?.performance);
  const scoreRaw = numOf(perfCat?.score);
  const performanceScore = scoreRaw == null ? null : Math.round(scoreRaw * 100);

  const field = parseField(obj(json.loadingExperience));
  const metrics = field.hasFieldData
    ? field.metrics
    : parseLab(obj(lighthouse?.audits));

  const data: SiteHealthData = {
    url,
    strategy,
    performanceScore,
    overallCwv: field.overall,
    hasFieldData: field.hasFieldData,
    metrics,
  };

  cache.set(cacheKey, { at: Date.now(), data });
  return data;
}
