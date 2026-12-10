import { gscQuery, type GscScope } from "@/lib/seo-autopilot/gsc-store";

export type TopicSuggestion = { keyword: string; impressions: number; position: number; source: "GSC" | "SERVICE_CITY" };

const STOP = new Set(["the", "and", "for", "near", "with", "you", "your", "how", "what", "best", "top", "are", "can"]);
const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((w) => w.length >= 3 && !STOP.has(w));

/** Positions 4–20 over the last 90 days, ≥ 10 impressions, most impressions first. */
export async function fetchStrikingQueries(scope: GscScope) {
  const rows = await gscQuery<{ query: string; impressions: string | number; position: string | number }>(
    scope,
    `SELECT query_text AS query,
            SUM(impressions) AS impressions,
            SUM(position_x_impr)::float / NULLIF(SUM(impressions), 0) AS position
       FROM analytics_api.gsc_query_page_day
      WHERE client_key = $1 AND source_id = ANY($2::int[])
        AND day >= CURRENT_DATE - INTERVAL '90 days'
        AND query_text IS NOT NULL AND query_text <> ''
      GROUP BY query_text
     HAVING SUM(impressions) >= 10
        AND SUM(position_x_impr)::float / NULLIF(SUM(impressions), 0) BETWEEN 4 AND 20
      ORDER BY SUM(impressions) DESC
      LIMIT 30`,
    []
  );
  return rows.map((r) => ({
    query: r.query,
    impressions: Number(r.impressions),
    position: Math.round(Number(r.position) * 10) / 10,
  }));
}

/**
 * LOCAL posts: 90-day GSC queries containing any of the area names (>= 5
 * impressions, top 50). Coarse ILIKE here; mentionsArea does the whole-word check.
 */
export async function fetchAreaQueries(scope: GscScope, areaNames: string[]) {
  const patterns = [...new Set(areaNames.map((a) => a.trim().toLowerCase()).filter(Boolean))].map((a) => `%${a}%`);
  if (patterns.length === 0) return [];
  const rows = await gscQuery<{ query: string; impressions: string | number; position: string | number }>(
    scope,
    `SELECT query_text AS query,
            SUM(impressions) AS impressions,
            SUM(position_x_impr)::float / NULLIF(SUM(impressions), 0) AS position
       FROM analytics_api.gsc_query_page_day
      WHERE client_key = $1 AND source_id = ANY($2::int[])
        AND day >= CURRENT_DATE - INTERVAL '90 days'
        AND query_text ILIKE ANY($3)
      GROUP BY query_text
     HAVING SUM(impressions) >= 5
      ORDER BY SUM(impressions) DESC
      LIMIT 50`,
    [patterns]
  );
  return rows.map((r) => ({
    query: r.query,
    impressions: Number(r.impressions),
    position: Math.round(Number(r.position) * 10) / 10,
  }));
}

/** True when every significant word of the keyword appears in one covered title/slug/url. */
export function isCovered(keyword: string, covered: string[]): boolean {
  const need = words(keyword);
  if (need.length === 0) return false;
  return covered.some((c) => {
    const have = new Set(words(c));
    return need.every((w) => have.has(w));
  });
}

export function serviceCityIdeas(services: string[], areas: string[], covered: string[], n = 5): TopicSuggestion[] {
  const cities = areas.map((a) => a.split(",")[0].trim()).filter(Boolean);
  const out: TopicSuggestion[] = [];
  for (const s of services) {
    for (const c of cities.length ? cities : [""]) {
      const keyword = `${s} ${c}`.trim().toLowerCase();
      if (!isCovered(keyword, covered)) out.push({ keyword, impressions: 0, position: 0, source: "SERVICE_CITY" });
      if (out.length >= n) return out;
    }
  }
  return out;
}

/** kw-weakness-finder "Current Rank": the client's 90-day GSC average position for each exact query. */
export async function fetchQueryPositions(scope: GscScope, keywords: string[]): Promise<Map<string, number>> {
  const qs = [...new Set(keywords.map((k) => k.trim().toLowerCase()).filter(Boolean))];
  if (qs.length === 0) return new Map();
  const rows = await gscQuery<{ query: string; position: string | number | null }>(
    scope,
    `SELECT lower(query_text) AS query,
            SUM(position_x_impr)::float / NULLIF(SUM(impressions), 0) AS position
       FROM analytics_api.gsc_query_page_day
      WHERE client_key = $1 AND source_id = ANY($2::int[])
        AND day >= CURRENT_DATE - INTERVAL '90 days'
        AND lower(query_text) = ANY($3)
      GROUP BY lower(query_text)`,
    [qs]
  );
  return new Map(
    rows.filter((r) => r.position !== null).map((r) => [r.query, Math.round(Number(r.position) * 10) / 10])
  );
}

/** Up to 5 uncovered striking-distance queries; topped up with service × city ideas when fewer than 3. */
export async function suggestTopics(opts: {
  gsc: GscScope | null;
  services: string[];
  areas: string[];
  covered: string[];
}): Promise<TopicSuggestion[]> {
  let gsc: TopicSuggestion[] = [];
  if (opts.gsc) {
    try {
      gsc = (await fetchStrikingQueries(opts.gsc))
        .filter((q) => !isCovered(q.query, opts.covered))
        .slice(0, 5)
        .map((q) => ({ keyword: q.query, impressions: q.impressions, position: q.position, source: "GSC" as const }));
    } catch (e) {
      console.warn("[blog] GSC topics failed:", e instanceof Error ? e.message : e);
    }
  }
  if (gsc.length >= 3) return gsc;
  return [...gsc, ...serviceCityIdeas(opts.services, opts.areas, opts.covered, 5 - gsc.length)];
}
