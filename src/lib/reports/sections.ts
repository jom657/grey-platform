// Rankings, map-grid and AI-visibility sections of the client report. Stored or cached data only:
// nothing here calls an external API, the sidecar or an LLM. Each reader returns null when there is
// nothing to show; getClientReport also wraps each in a try so one failure leaves the rest intact.
import { readSnapshot } from "@/lib/analytics-snapshots";
import { mapLocationsForClient } from "@/lib/seo-utils/grid-summary";
import type { WeeklyQueryRow } from "@/lib/analytics-store/read";

export type Rankings = {
  weeks: { top3: number; top10: number; top20: number; rest: number }[];
  top3: number;
  top10: number;
  gained: number;
};
export type MapGrid = { links: { label: string; url: string | null; keywordCount: number; ranAt: string }[] };
export type AiVisibility = { engine: string; mentioned: boolean }[];

const MAX_TRACKED = 100;

function bucketOf(pos: number): "top3" | "top10" | "top20" | "rest" {
  return pos <= 3 ? "top3" : pos <= 10 ? "top10" : pos <= 20 ? "top20" : "rest";
}

/**
 * Weekly position buckets for the month's tracked queries (the top 100 by impressions). A week
 * counts only the queries that showed in it, so each week sums to the queries seen that week.
 * top3 / top10 are the latest week's counts (top10 includes top 3); gained is the queries in the
 * top 10 in the latest week that weren't in the first week.
 */
export function buildRankings(rows: WeeklyQueryRow[]): Rankings | null {
  if (rows.length === 0) return null;
  const totals = new Map<string, number>();
  for (const r of rows) totals.set(r.query, (totals.get(r.query) ?? 0) + r.impressions);
  const tracked = new Set([...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, MAX_TRACKED).map(([q]) => q));
  const byWeek = new Map<string, Map<string, number>>();
  for (const r of rows) {
    if (!tracked.has(r.query) || r.impressions <= 0) continue;
    const m = byWeek.get(r.week) ?? new Map<string, number>();
    m.set(r.query, r.posx / r.impressions);
    byWeek.set(r.week, m);
  }
  const keys = [...byWeek.keys()].sort();
  if (keys.length === 0) return null;
  const weeks = keys.map((k) => {
    const b = { top3: 0, top10: 0, top20: 0, rest: 0 };
    for (const pos of byWeek.get(k)!.values()) b[bucketOf(pos)]++;
    return b;
  });
  const first = byWeek.get(keys[0])!;
  const last = byWeek.get(keys[keys.length - 1])!;
  let top3 = 0;
  let top10 = 0;
  let gained = 0;
  for (const [query, pos] of last) {
    if (pos <= 3) top3++;
    if (pos <= 10) {
      top10++;
      const before = first.get(query);
      if (keys.length > 1 && (before === undefined || before > 10)) gained++;
    }
  }
  return { weeks, top3, top10, gained };
}

/** The client's confirmed SEO Utils grid locations (stored runs; house client data only, so white-label clients get null). */
export async function readMapGrid(clientAccountId: string): Promise<MapGrid | null> {
  const locations = await mapLocationsForClient(clientAccountId, { includeCompetitors: false });
  if (locations.length === 0) return null;
  // SEO Utils keeps no shareable report URL on the link, so none is shown yet.
  return { links: locations.map((l) => ({ label: l.label, url: null, keywordCount: l.keywords.length, ranAt: l.ranAt })) };
}

/** The cached LLM visibility result, one row per engine (mentioned for any question). Null when nothing is cached. */
export async function readAiVisibility(clientKey: number): Promise<AiVisibility | null> {
  const snap = await readSnapshot<{ models?: string[]; prompts?: { cells?: { model: string; mentioned: boolean }[] }[] }>(clientKey, "llm-visibility");
  const data = snap?.payload;
  if (!data || !Array.isArray(data.models) || data.models.length === 0) return null;
  const result = data.models.map((engine) => ({
    engine,
    mentioned: (data.prompts ?? []).some((p) => (p.cells ?? []).some((c) => c.model === engine && c.mentioned)),
  }));
  return result;
}
