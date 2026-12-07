import prisma from "@/lib/prisma";
import { HOUSE_AGENCY_ID, MAP_GRID_FEATURE } from "@/lib/agencies/constants";
import { agencyHasFeature } from "@/lib/agencies/features";
import { monthWindow } from "./month";
import type { MonthFacts } from "./types";

/**
 * Google Maps grid numbers for a Monthly highlights month. First the client's
 * platform grids (DONE scans; only when its agency has Map rank grids, house
 * included), then the imported SEO Utils runs of its CONFIRMED grid links
 * (house clients only, most keywords first); at most 3 locations in all.
 * Per location: the last run inside the month vs the last run inside the month
 * before (for a platform grid, of the same geometry). When both exist, both
 * numbers use only the keywords the two runs share, so a keyword edit doesn't
 * fake a move.
 */

const MAX_LOCATIONS = 3;
const MAX_MOVERS = 3;
const MIN_MOVE = 1;

type Run = { pointCount: number; keywords: { keyword: string; avgRank: number; top3: number }[] };
type Location = NonNullable<MonthFacts["maps"]>["locations"][number];

const round1 = (n: number) => Math.round(n * 10) / 10;

function summarise(run: Run, keywords: Set<string>) {
  const ks = run.keywords.filter((k) => keywords.has(k.keyword));
  if (ks.length === 0) return null;
  return {
    avgRank: round1(ks.reduce((s, k) => s + k.avgRank, 0) / ks.length),
    top3Share: run.pointCount > 0 ? round1((ks.reduce((s, k) => s + k.top3, 0) / (run.pointCount * ks.length)) * 100) : 0,
  };
}

const runSelect = { pointCount: true, keywords: { select: { keyword: true, avgRank: true, top3: true } } } as const;
const between = (start: string, end: string) => ({ gte: new Date(`${start}T00:00:00Z`), lt: new Date(`${end}T00:00:00Z`) });

function lastRunIn(reportId: number, start: string, end: string): Promise<Run | null> {
  return prisma.mapGridRun.findFirst({
    where: { source: "SEO_UTILS", reportId, ranAt: between(start, end) },
    orderBy: { ranAt: "desc" },
    select: runSelect,
  });
}

function lastPlatformRunIn(gridId: string, start: string, end: string, geometryVersion?: number | null) {
  return prisma.mapGridRun.findFirst({
    where: {
      source: "PLATFORM",
      status: "DONE",
      gridId,
      ...(geometryVersion !== undefined ? { geometryVersion } : {}),
      ranAt: between(start, end),
    },
    orderBy: { ranAt: "desc" },
    select: { ...runSelect, geometryVersion: true },
  });
}

/** One location from the month's run and the previous month's (null when the month has none). */
function locationOf(label: string, cur: Run | null, pri: Run | null): Location | null {
  if (!cur || cur.keywords.length === 0) return null;
  const curKeys = new Set(cur.keywords.map((k) => k.keyword));
  const shared = pri ? new Set(pri.keywords.map((k) => k.keyword).filter((k) => curKeys.has(k))) : null;
  const use = shared && shared.size > 0 ? shared : curKeys;
  const now = summarise(cur, use)!;
  const before = shared && shared.size > 0 && pri ? summarise(pri, shared) : null;

  const movers =
    shared && pri
      ? cur.keywords
          .filter((k) => shared.has(k.keyword))
          .map((k) => ({ keyword: k.keyword, current: k.avgRank, prior: pri.keywords.find((p) => p.keyword === k.keyword)!.avgRank }))
          .filter((m) => Math.abs(m.prior - m.current) >= MIN_MOVE)
          .sort((a, b) => Math.abs(b.prior - b.current) - Math.abs(a.prior - a.current))
          .slice(0, MAX_MOVERS)
      : [];

  return {
    label,
    avgRank: { current: now.avgRank, prior: before?.avgRank ?? null },
    top3Share: { current: now.top3Share, prior: before?.top3Share ?? null },
    movers,
  };
}

export async function mapFacts(clientAccountId: string | null, month: string): Promise<MonthFacts["maps"]> {
  if (!clientAccountId) return null;
  const client = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { agencyId: true, agency: { select: { kind: true, features: true } } },
  });
  if (!client) return null;

  const w = monthWindow(month);
  const locations: Location[] = [];

  if (client.agency && agencyHasFeature(client.agency, MAP_GRID_FEATURE)) {
    const grids = await prisma.mapGrid.findMany({
      where: { clientAccountId },
      orderBy: { createdAt: "asc" },
      select: { id: true, label: true },
    });
    for (const grid of grids) {
      if (locations.length >= MAX_LOCATIONS) break;
      const cur = await lastPlatformRunIn(grid.id, w.currentStart, w.currentEnd);
      if (!cur || cur.keywords.length === 0) continue;
      const pri = await lastPlatformRunIn(grid.id, w.priorStart, w.priorEnd, cur.geometryVersion);
      const loc = locationOf(grid.label, cur, pri);
      if (loc) locations.push(loc);
    }
  }

  if (client.agencyId !== HOUSE_AGENCY_ID || locations.length >= MAX_LOCATIONS) return locations.length ? { locations } : null;

  const links = await prisma.seoUtilsLink.findMany({
    where: { kind: "GRID", status: "CONFIRMED", clientAccountId },
    select: { sourceKey: true, label: true, keywordCount: true },
  });
  links.sort((a, b) => b.keywordCount - a.keywordCount);

  for (const link of links) {
    if (locations.length >= MAX_LOCATIONS) break;
    const reportId = Number(link.sourceKey);
    if (!Number.isInteger(reportId)) continue;
    const cur = await lastRunIn(reportId, w.currentStart, w.currentEnd);
    if (!cur || cur.keywords.length === 0) continue;
    const pri = await lastRunIn(reportId, w.priorStart, w.priorEnd);
    const loc = locationOf(link.label, cur, pri);
    if (loc) locations.push(loc);
  }
  return locations.length ? { locations } : null;
}
