import prisma from "@/lib/prisma";
import { HOUSE_AGENCY_ID } from "@/lib/agencies/constants";

/**
 * Map rankings for one client, from the imported SEO Utils grid runs: per
 * confirmed location, the latest run per keyword vs the run before it and vs
 * the run closest to a month earlier. Lower rank is better.
 */

const DAY_MS = 86_400_000;
/** Runs read per location: enough to reach ~30 days back on a weekly schedule. */
const RUNS_PER_LOCATION = 8;

export type RunWithKeywords = { ranAt: Date; pointCount: number; keywords: { keyword: string; avgRank: number; top3: number }[] };

export type KeywordRow = {
  keyword: string;
  avgRank: number;
  top3: number;
  points: number;
  /** avgRank: older − latest (positive = better); top3: latest − older. */
  vsPrevious: { avgRank: number; top3: number } | null;
  vsMonthAgo: { avgRank: number; top3: number } | null;
};

export type MapCompetitor = { title: string; rating: number | null; reviews: number | null; avgRank: number; beatsInTop3: number };

export type MapLocation = {
  linkId: string;
  label: string;
  ranAt: string;
  previousAt: string | null;
  monthAgoAt: string | null;
  gridSize: number;
  keywords: KeywordRow[];
  /** Null for CLIENT users (competitor names are team-only). */
  competitors: MapCompetitor[] | null;
};

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Index of the run closest to 30 days before `latest`, at least 20 days older; null if none. */
export function pickMonthAgo(runs: { ranAt: Date }[], latest: Date): number | null {
  const target = latest.getTime() - 30 * DAY_MS;
  let best: number | null = null;
  runs.forEach((r, i) => {
    if (latest.getTime() - r.ranAt.getTime() < 20 * DAY_MS) return;
    if (best === null || Math.abs(r.ranAt.getTime() - target) < Math.abs(runs[best].ranAt.getTime() - target)) best = i;
  });
  return best;
}

export function compareRuns(latest: RunWithKeywords, previous: RunWithKeywords | null, monthAgo: RunWithKeywords | null): KeywordRow[] {
  const diff = (k: RunWithKeywords["keywords"][number], older: RunWithKeywords | null) => {
    const o = older?.keywords.find((x) => x.keyword === k.keyword);
    return o ? { avgRank: round1(o.avgRank - k.avgRank), top3: k.top3 - o.top3 } : null;
  };
  return latest.keywords.map((k) => ({
    keyword: k.keyword,
    avgRank: k.avgRank,
    top3: k.top3,
    points: latest.pointCount,
    vsPrevious: diff(k, previous),
    vsMonthAgo: diff(k, monthAgo),
  }));
}

/** Confirmed grid locations of a house client, most keywords first. White-label → []. */
export async function mapLocationsForClient(clientAccountId: string, opts: { includeCompetitors: boolean }): Promise<MapLocation[]> {
  const client = await prisma.clientAccount.findUnique({ where: { id: clientAccountId }, select: { agencyId: true } });
  if (client?.agencyId !== HOUSE_AGENCY_ID) return [];

  const links = await prisma.seoUtilsLink.findMany({
    where: { kind: "GRID", status: "CONFIRMED", clientAccountId },
    select: { id: true, sourceKey: true, label: true, keywordCount: true },
  });
  links.sort((a, b) => b.keywordCount - a.keywordCount);

  const out: MapLocation[] = [];
  for (const link of links) {
    const reportId = Number(link.sourceKey);
    if (!Number.isInteger(reportId)) continue;
    const runs = await prisma.mapGridRun.findMany({
      where: { source: "SEO_UTILS", reportId },
      orderBy: { ranAt: "desc" },
      take: RUNS_PER_LOCATION,
      select: {
        ranAt: true,
        gridSize: true,
        pointCount: true,
        competitors: true,
        keywords: { select: { keyword: true, avgRank: true, top3: true }, orderBy: { keyword: "asc" } },
      },
    });
    if (runs.length === 0) continue;
    const [latest, previous] = runs;
    const m = pickMonthAgo(runs.slice(1), latest.ranAt);
    const monthAgo = m === null ? null : runs.slice(1)[m];
    out.push({
      linkId: link.id,
      label: link.label,
      ranAt: latest.ranAt.toISOString(),
      previousAt: previous?.ranAt.toISOString() ?? null,
      monthAgoAt: monthAgo?.ranAt.toISOString() ?? null,
      gridSize: latest.gridSize,
      keywords: compareRuns(latest, previous ?? null, monthAgo),
      competitors: opts.includeCompetitors
        ? ((latest.competitors as MapCompetitor[] | null) ?? []).map((c) => ({
            title: c.title,
            rating: c.rating,
            reviews: c.reviews,
            avgRank: c.avgRank,
            beatsInTop3: c.beatsInTop3,
          }))
        : null,
    });
  }
  return out;
}
