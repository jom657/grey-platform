import prisma from "@/lib/prisma";
import { MAP_GRID_FEATURE } from "@/lib/agencies/constants";
import { clientHasFeature } from "@/lib/agencies/features";
import type { MapCompetitor } from "@/lib/seo-utils/grid-summary";
import { estimateScanCostUsd } from "./constants";
import { isStaleRun, lastRunNowBlock } from "./run-state";
import { shareOfLocalVoice } from "./summary";
import type { GridSnapshot, MapGridView, StoredCompetitor } from "./types";

export type ViewGrid = {
  id: string;
  label: string;
  businessName: string;
  address: string | null;
  placeId: string | null;
  cid: string | null;
  centerLat: number;
  centerLng: number;
  gridSize: number;
  radiusMiles: number;
  keywords: string[];
  active: boolean;
  nextRunAt: Date | null;
  geometryVersion: number;
};

export type ViewRun = {
  status: string;
  error: string | null;
  ranAt: Date;
  geometryVersion: number | null;
  baseline: boolean;
  /** The run's own grid size; with `until` the view shows the geometry of that scan. */
  gridSize?: number;
  /** The run's own radius; with `until` the view shows the radius of that scan. */
  radiusMiles?: number | null;
  pointCount: number;
  points: unknown;
  competitors: unknown;
  keywords: { keyword: string; avgRank: number; top3: number; ranks: unknown }[];
};

export const viewRunInclude = { keywords: true } as const;

/** Shown instead of the stored error to anyone but the platform team (no provider names or API paths). */
export const NEUTRAL_SCAN_ERROR = "The last scan didn't finish. We'll try again.";
export const NEUTRAL_PAUSED_ERROR = "Paused after two failed scans. Resume the grid to try again.";
/** Stored errors we write ourselves, safe for any viewer. */
const SAFE_ERRORS = new Set(["Scan failed", "Scan timed out", "Map rank grids are turned off for this agency"]);

function failedOrStale(run: ViewRun | undefined, now: Date): run is ViewRun {
  return !!run && (run.status === "FAILED" || isStaleRun(run, now));
}

function snapshot(run: ViewRun, kw: ViewRun["keywords"][number]): GridSnapshot {
  return {
    ranAt: run.ranAt.toISOString(),
    ranks: kw.ranks as (number | null)[],
    avgRank: kw.avgRank,
    top3: kw.top3,
    solv: shareOfLocalVoice(kw.top3, run.pointCount),
  };
}

/**
 * Pure. `runs` are the grid's PLATFORM runs, newest first, any status. Without `until` the view
 * uses the grid's current geometry. With `until` (a report for a past month) it uses the geometry
 * of the newest DONE scan up to then, so an old month still shows that month's grid.
 * `rawErrors` (platform team only) shows the stored scan error; everyone else gets a neutral message.
 */
export function buildMapGridView(
  grid: ViewGrid,
  runs: ViewRun[],
  opts: { includeCompetitors: boolean; until?: Date; now: Date; rawErrors?: boolean },
): MapGridView {
  const { now } = opts;
  const newestFirst = [...runs].sort((a, b) => b.ranAt.getTime() - a.ranAt.getTime());
  const newest = newestFirst[0];

  const done = newestFirst.filter((r) => r.status === "DONE" && (!opts.until || r.ranAt.getTime() <= opts.until.getTime()));
  const geometry = opts.until ? done[0]?.geometryVersion ?? grid.geometryVersion : grid.geometryVersion;
  const eligible = done.filter((r) => r.geometryVersion === geometry);
  const latestRun = eligible[0] ?? null;
  const baselineRun = eligible.find((r) => r.baseline) ?? null;
  const oldestFirst = [...eligible].reverse();

  const keywordsView = grid.keywords.map((keyword) => {
    const latestKw = latestRun?.keywords.find((k) => k.keyword === keyword);
    let before: GridSnapshot | null = null;
    if (latestRun && latestKw) {
      const baseKw = baselineRun?.keywords.find((k) => k.keyword === keyword);
      if (baselineRun && baseKw) {
        if (baselineRun.ranAt < latestRun.ranAt) before = snapshot(baselineRun, baseKw);
      } else {
        const first = oldestFirst.find((r) => r.keywords.some((k) => k.keyword === keyword));
        if (first && first.ranAt < latestRun.ranAt) {
          before = snapshot(first, first.keywords.find((k) => k.keyword === keyword)!);
        }
      }
    }
    return { keyword, latest: latestRun && latestKw ? snapshot(latestRun, latestKw) : null, before };
  });

  const running = newestFirst.some((r) => r.status === "RUNNING" && !isStaleRun(r, now));

  let lastError: string | null = null;
  if (failedOrStale(newest, now)) {
    const stored = newest.status === "FAILED" ? newest.error || "Scan failed" : "Scan timed out";
    const safe = opts.rawErrors || SAFE_ERRORS.has(stored);
    // The pause text only when two failed scans in a row paused it (not a manual pause plus one failure).
    const pausedByFailures = !grid.active && failedOrStale(newestFirst[1], now);
    if (pausedByFailures) lastError = safe ? `Paused after two failed scans: ${stored}` : NEUTRAL_PAUSED_ERROR;
    else lastError = safe ? stored : NEUTRAL_SCAN_ERROR;
  }

  let runNowBlockedReason: string | null = null;
  if (!grid.active) runNowBlockedReason = "Resume the grid to run it";
  else if (running) runNowBlockedReason = "A scan is already running";
  else runNowBlockedReason = lastRunNowBlock(newestFirst, now);

  return {
    gridId: grid.id,
    label: grid.label,
    businessName: grid.businessName,
    address: grid.address,
    placeId: grid.placeId,
    cid: grid.cid,
    centerLat: grid.centerLat,
    centerLng: grid.centerLng,
    gridSize: (opts.until ? latestRun?.gridSize : undefined) ?? grid.gridSize,
    radiusMiles: (opts.until ? latestRun?.radiusMiles : undefined) ?? grid.radiusMiles,
    keywords: grid.keywords,
    active: grid.active,
    nextRunAt: grid.nextRunAt ? grid.nextRunAt.toISOString() : null,
    running,
    lastError,
    canRunNow: runNowBlockedReason === null,
    runNowBlockedReason,
    costPerScanUsd: estimateScanCostUsd(grid.gridSize, grid.keywords.length),
    points: latestRun ? (latestRun.points as [number, number][]) : [],
    keywordsView,
    competitors: opts.includeCompetitors
      ? latestRun
        ? ((latestRun.competitors as StoredCompetitor[] | null) ?? []).map(
            (c): MapCompetitor => ({
              title: c.title,
              rating: c.rating,
              reviews: c.reviews,
              avgRank: c.avgRank,
              beatsInTop3: c.beatsInTop3,
            }),
          )
        : []
      : null,
  };
}

/** Platform side: every grid of the client, `[]` when the client's agency lacks the feature. */
export async function listClientMapGrids(
  clientAccountId: string,
  opts: { includeCompetitors: boolean; until?: Date; rawErrors?: boolean },
): Promise<MapGridView[]> {
  if (!(await clientHasFeature(clientAccountId, MAP_GRID_FEATURE))) return [];
  const grids = await prisma.mapGrid.findMany({
    where: { clientAccountId },
    orderBy: { createdAt: "asc" },
    include: { runs: { where: { source: "PLATFORM" }, orderBy: { ranAt: "desc" }, include: viewRunInclude } },
  });
  const now = new Date();
  return grids.map((g) => buildMapGridView(g, g.runs, { ...opts, now }));
}
