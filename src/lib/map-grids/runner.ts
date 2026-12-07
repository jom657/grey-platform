import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { MAP_GRID_FEATURE } from "@/lib/agencies/constants";
import { agencyHasFeature, clientHasFeature, featureClientWhere } from "@/lib/agencies/features";
import { isDataForSeoConfigured } from "@/lib/dataforseo/client";
import {
  FAILURE_RETRY_DAYS,
  MAPS_LIVE_COST_USD,
  MONTHLY_INTERVAL_DAYS,
  RUN_NOW_COOLDOWN_MS,
  STALE_RUN_MS,
} from "./constants";
import { scanGrid, ScanError } from "./scan";

const DAY_MS = 86_400_000;
const MAX_ERROR_LENGTH = 300;

type StartResult = { ok: true; runId: string } | { ok: false; error: string };

/** A RUNNING row older than 30 minutes counts as FAILED. */
export function isStaleRun(run: { status: string; ranAt: Date }, now: Date): boolean {
  return run.status === "RUNNING" && now.getTime() - run.ranAt.getTime() > STALE_RUN_MS;
}

/** Run now allows one finished scan per grid per 24 h. A FAILED or stale run doesn't count. */
export function lastRunNowBlock(runs: { status: string; ranAt: Date }[], now: Date): string | null {
  const recent = runs
    .filter((r) => r.status === "DONE" && now.getTime() - r.ranAt.getTime() < RUN_NOW_COOLDOWN_MS)
    .sort((a, b) => b.ranAt.getTime() - a.ranAt.getTime())[0];
  if (!recent) return null;
  const until = new Date(recent.ranAt.getTime() + RUN_NOW_COOLDOWN_MS);
  const when = until.toLocaleString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return `You can run this again after ${when} UTC`;
}

function shortError(e: unknown): string {
  const message = e instanceof Error ? e.message : String(e);
  return message.replace(/\s+/g, " ").trim().slice(0, MAX_ERROR_LENGTH) || "Scan failed";
}

/**
 * Create the RUNNING row for a scan, or say why not. Concurrent starts for one grid
 * (double click, Run now during the cron) are serialised by a row lock on the grid
 * (SELECT ... FOR UPDATE) taken first in the transaction: the second start waits,
 * then sees the first one's RUNNING row.
 */
export async function startMapGridRun(
  gridId: string,
  userId: string | null,
  opts: { monthly?: boolean; now?: Date } = {},
): Promise<StartResult> {
  if (!isDataForSeoConfigured()) return { ok: false, error: "Map grid scans aren't set up on this server" };
  const now = opts.now ?? new Date();

  const grid = await prisma.mapGrid.findUnique({
    where: { id: gridId },
    include: { clientAccount: { select: { status: true, agency: { select: { kind: true, features: true } } } } },
  });
  if (!grid) return { ok: false, error: "Grid not found" };
  if (!grid.active) return { ok: false, error: "This grid is paused" };
  if (grid.clientAccount.status !== "ACTIVE") return { ok: false, error: "This client isn't active" };
  if (!agencyHasFeature(grid.clientAccount.agency, MAP_GRID_FEATURE)) {
    return { ok: false, error: "Map rank grids are turned off for this agency" };
  }

  return prisma.$transaction(async (tx): Promise<StartResult> => {
    await tx.$queryRaw`SELECT "id" FROM "MapGrid" WHERE "id" = ${gridId} FOR UPDATE`;
    const running = await tx.mapGridRun.findMany({
      where: { gridId, source: "PLATFORM", status: "RUNNING" },
      select: { id: true, status: true, ranAt: true },
    });
    const stale = running.filter((r) => isStaleRun(r, now));
    if (stale.length < running.length) return { ok: false, error: "A scan is already running" };
    if (stale.length) {
      await tx.mapGridRun.updateMany({
        where: { id: { in: stale.map((r) => r.id) }, status: "RUNNING" },
        data: { status: "FAILED", error: "Scan timed out" },
      });
    }

    if (!opts.monthly) {
      const recent = await tx.mapGridRun.findMany({
        where: {
          gridId,
          source: "PLATFORM",
          status: "DONE",
          ranAt: { gt: new Date(now.getTime() - RUN_NOW_COOLDOWN_MS) },
        },
        select: { status: true, ranAt: true },
      });
      const block = lastRunNowBlock(recent, now);
      if (block) return { ok: false, error: block };
    }

    const run = await tx.mapGridRun.create({
      data: {
        source: "PLATFORM",
        status: "RUNNING",
        gridId,
        ranAt: now,
        gridSize: grid.gridSize,
        pointCount: grid.gridSize * grid.gridSize,
        radiusMiles: grid.radiusMiles,
        centerLat: grid.centerLat,
        centerLng: grid.centerLng,
        geometryVersion: grid.geometryVersion,
        startedById: userId,
        points: [],
        competitors: [],
      },
      select: { id: true },
    });
    return { ok: true, runId: run.id };
  });
}

async function failRun(runId: string, error: string, costUsd: number | null): Promise<void> {
  const now = new Date();
  const run = await prisma.mapGridRun.findUnique({
    where: { id: runId },
    select: { gridId: true, ranAt: true },
  });
  // One transaction, so a crash can't leave the run FAILED with the grid's nextRunAt stale.
  await prisma.$transaction(async (tx) => {
    await tx.mapGridRun.update({
      where: { id: runId },
      data: { status: "FAILED", error, ...(costUsd === null ? {} : { costUsd }) },
    });
    if (!run?.gridId) return;

    // Two failed scans in a row pause the grid; the error stays on the run for the card.
    const previous = await tx.mapGridRun.findFirst({
      where: { gridId: run.gridId, source: "PLATFORM", id: { not: runId }, ranAt: { lt: run.ranAt } },
      orderBy: { ranAt: "desc" },
      select: { status: true, ranAt: true },
    });
    const previousFailed = !!previous && (previous.status === "FAILED" || isStaleRun(previous, now));
    await tx.mapGrid.update({
      where: { id: run.gridId },
      data: {
        nextRunAt: new Date(now.getTime() + FAILURE_RETRY_DAYS * DAY_MS),
        ...(previousFailed ? { active: false } : {}),
      },
    });
  });
}

/** Perform the scan for a RUNNING row. Never throws: it runs after the response. */
export async function executeMapGridRun(runId: string): Promise<void> {
  try {
    const run = await prisma.mapGridRun.findUnique({
      where: { id: runId },
      include: { grid: true },
    });
    if (!run || !run.grid || run.status !== "RUNNING") return;
    const grid = run.grid;

    if (!(await clientHasFeature(grid.clientAccountId, MAP_GRID_FEATURE))) {
      await failRun(runId, "Map rank grids are turned off for this agency", null);
      return;
    }

    let result;
    try {
      result = await scanGrid({
        centerLat: run.centerLat ?? grid.centerLat,
        centerLng: run.centerLng ?? grid.centerLng,
        gridSize: run.gridSize,
        radiusMiles: run.radiusMiles ?? grid.radiusMiles,
        keywords: grid.keywords,
        placeId: grid.placeId,
        cid: grid.cid,
        businessName: grid.businessName,
      });
    } catch (e) {
      const cost = e instanceof ScanError ? e.calls * MAPS_LIVE_COST_USD : null;
      console.error("[map-grids] scan failed:", shortError(e));
      await failRun(runId, shortError(e), cost);
      return;
    }

    const geometryVersion = run.geometryVersion ?? grid.geometryVersion;
    await prisma.$transaction(async (tx) => {
      const earlierBaseline = await tx.mapGridRun.count({
        where: { gridId: grid.id, source: "PLATFORM", status: "DONE", geometryVersion },
      });
      await tx.mapGridRun.update({
        where: { id: runId },
        data: {
          status: "DONE",
          error: null,
          costUsd: result.calls * MAPS_LIVE_COST_USD,
          baseline: earlierBaseline === 0,
          points: result.points as unknown as Prisma.InputJsonValue,
          competitors: result.competitors as unknown as Prisma.InputJsonValue,
          keywords: {
            create: result.keywords.map((k) => ({
              keyword: k.keyword,
              avgRank: k.avgRank,
              top3: k.top3,
              top10: k.top10,
              found: k.found,
              ranks: k.ranks as unknown as Prisma.InputJsonValue,
            })),
          },
        },
      });
      await tx.mapGrid.update({
        where: { id: grid.id },
        data: { nextRunAt: new Date(run.ranAt.getTime() + MONTHLY_INTERVAL_DAYS * DAY_MS) },
      });
    });
  } catch (e) {
    console.error("[map-grids] run crashed:", shortError(e));
    try {
      await prisma.mapGridRun.updateMany({
        where: { id: runId, status: "RUNNING" },
        data: { status: "FAILED", error: shortError(e) },
      });
    } catch (inner) {
      console.error("[map-grids] could not mark run failed:", shortError(inner));
    }
  }
}

/** Monthly sweep: scan every due grid, one at a time. */
export async function runDueMapGrids(now: Date = new Date()): Promise<{ scanned: number; failed: number }> {
  const due = await prisma.mapGrid.findMany({
    where: {
      active: true,
      OR: [{ nextRunAt: { lte: now } }, { nextRunAt: null }],
      clientAccount: { status: "ACTIVE", ...featureClientWhere(MAP_GRID_FEATURE) },
    },
    select: { id: true },
    orderBy: { nextRunAt: "asc" },
  });

  let scanned = 0;
  let failed = 0;
  for (const { id } of due) {
    const started = await startMapGridRun(id, null, { monthly: true, now });
    if (!started.ok) continue;
    scanned++;
    await executeMapGridRun(started.runId);
    const after = await prisma.mapGridRun.findUnique({ where: { id: started.runId }, select: { status: true } });
    if (after?.status !== "DONE") failed++;
  }
  return { scanned, failed };
}
