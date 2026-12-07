// Rankings, map-grid and AI-visibility sections of the client report. Stored or cached data only:
// nothing here calls an external API, the sidecar or an LLM. Each reader returns null when there is
// nothing to show; getClientReport also wraps each in a try so one failure leaves the rest intact.
import { readSnapshot } from "@/lib/analytics-snapshots";
import { mapLocationsForClient } from "@/lib/seo-utils/grid-summary";
import { listClientMapGrids } from "@/lib/map-grids/read";
import type { MapGridView } from "@/lib/map-grids/types";
import type { WeeklyQueryRow } from "@/lib/analytics-store/read";

export type Rankings = {
  weeks: { top3: number; top10: number; top20: number; rest: number }[];
  top3: number;
  top10: number;
  gained: number;
};
export type MapGrid = {
  /** Platform grids, read-only: the month's scan vs the baseline, no competitors. */
  grids: MapGridView[];
  /** House clients' SEO Utils locations, labels only. */
  links: { id: string; label: string; url: string | null; keywordCount: number; ranAt: string }[];
};
export type AiVisibility = { fetchedAt: string; engines: { engine: string; mentioned: boolean }[] };

const MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;

function bucketOf(pos: number | undefined): "top3" | "top10" | "top20" | "rest" {
  if (pos === undefined) return "rest";
  return pos <= 3 ? "top3" : pos <= 10 ? "top10" : pos <= 20 ? "top20" : "rest";
}

/**
 * Weekly position buckets over full 7-day weeks of the month window (a trailing part-week is
 * dropped). Every week sums to the tracked query count: a tracked query with no impressions in a
 * week is "rest". top3 / top10 are the last full week's counts (top10 includes top 3); gained is
 * the queries in the top 10 in the last full week that weren't in the top 10 in the first.
 */
export function buildRankings(tracked: string[], rows: WeeklyQueryRow[], weekCount: number): Rankings | null {
  if (tracked.length === 0 || weekCount < 1) return null;
  const pos = Array.from({ length: weekCount }, () => new Map<string, number>());
  for (const r of rows) {
    if (r.week < 0 || r.week >= weekCount || r.impressions <= 0) continue;
    pos[r.week].set(r.query, r.posx / r.impressions);
  }
  if (pos.every((m) => m.size === 0)) return null;
  const weeks = pos.map((m) => {
    const b = { top3: 0, top10: 0, top20: 0, rest: 0 };
    for (const q of tracked) b[bucketOf(m.get(q))]++;
    return b;
  });
  const first = pos[0];
  const last = pos[weekCount - 1];
  let top3 = 0;
  let top10 = 0;
  let gained = 0;
  for (const q of tracked) {
    const now = bucketOf(last.get(q));
    if (now === "top3") top3++;
    if (now === "top3" || now === "top10") {
      top10++;
      const before = bucketOf(first.get(q));
      if (before !== "top3" && before !== "top10") gained++;
    }
  }
  return { weeks, top3, top10, gained };
}

/** The client's confirmed SEO Utils grid locations (stored runs; house client data only, so white-label clients get null). */
/**
 * Map grids for the report month: platform grids (feature-gated inside listClientMapGrids; After =
 * newest DONE scan up to `until`, Before = that geometry's baseline) with the team-only parts
 * blanked, then the house client's SEO Utils labels. Null when there is neither.
 */
export async function readMapGrid(clientAccountId: string, until: Date): Promise<MapGrid | null> {
  const [views, locations] = await Promise.all([
    listClientMapGrids(clientAccountId, { includeCompetitors: false, until }),
    mapLocationsForClient(clientAccountId, { includeCompetitors: false }),
  ]);
  const grids = views.filter((v) => v.keywordsView.some((k) => k.latest)).map(forReport);
  if (grids.length === 0 && locations.length === 0) return null;
  // SEO Utils keeps no shareable report URL on the link, so none is shown yet.
  return {
    grids,
    links: locations.map((l) => ({ id: l.linkId, label: l.label, url: null, keywordCount: l.keywords.length, ranAt: l.ranAt })),
  };
}

/** The client sees the scans only: no errors, cost, schedule, Run now or competitors. */
function forReport(v: MapGridView): MapGridView {
  return {
    ...v,
    placeId: null,
    cid: null,
    nextRunAt: null,
    running: false,
    lastError: null,
    canRunNow: false,
    runNowBlockedReason: null,
    costPerScanUsd: 0,
    competitors: null,
  };
}

/** The cached LLM visibility result, one row per engine (mentioned for any question). Null when nothing is cached or it is over 90 days old. */
export async function readAiVisibility(clientKey: number, now: Date = new Date()): Promise<AiVisibility | null> {
  const snap = await readSnapshot<{ models?: string[]; prompts?: { cells?: { model: string; mentioned: boolean }[] }[] }>(clientKey, "llm-visibility");
  const data = snap?.payload;
  if (!snap || !data || !Array.isArray(data.models) || data.models.length === 0) return null;
  if (now.getTime() - snap.fetchedAt.getTime() > MAX_AGE_MS) return null;
  const engines = data.models.map((engine) => ({
    engine,
    mentioned: (data.prompts ?? []).some((p) => (p.cells ?? []).some((c) => c.model === engine && c.mentioned)),
  }));
  return { fetchedAt: snap.fetchedAt.toISOString(), engines };
}
