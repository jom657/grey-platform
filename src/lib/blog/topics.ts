import { magnetQuery, isMagnetConfigured } from "@/lib/magnet/db";

export type TopicSuggestion = { keyword: string; impressions: number; position: number; source: "GSC" | "SERVICE_CITY" };

const STOP = new Set(["the", "and", "for", "near", "with", "you", "your", "how", "what", "best", "top", "are", "can"]);
const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((w) => w.length >= 3 && !STOP.has(w));

/** Positions 4–20 over the last 90 days, ≥ 10 impressions, most impressions first. */
export async function fetchStrikingQueries(magnetClientId: number) {
  const rows = await magnetQuery<{ query: string; impressions: string | number; position: string | number }>(
    `SELECT query,
            SUM(impressions) AS impressions,
            SUM(position * impressions)::float / NULLIF(SUM(impressions), 0) AS position
       FROM google_search_console
      WHERE id_client = $1
        AND date >= CURRENT_DATE - INTERVAL '90 days'
        AND query IS NOT NULL AND query <> ''
      GROUP BY query
     HAVING SUM(impressions) >= 10
        AND SUM(position * impressions)::float / NULLIF(SUM(impressions), 0) BETWEEN 4 AND 20
      ORDER BY SUM(impressions) DESC
      LIMIT 30`,
    [magnetClientId]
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

/** Up to 5 uncovered striking-distance queries; topped up with service × city ideas when fewer than 3. */
export async function suggestTopics(opts: {
  magnetClientId: number | null;
  services: string[];
  areas: string[];
  covered: string[];
}): Promise<TopicSuggestion[]> {
  let gsc: TopicSuggestion[] = [];
  if (opts.magnetClientId && isMagnetConfigured()) {
    try {
      gsc = (await fetchStrikingQueries(opts.magnetClientId))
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
