import prisma from "@/lib/prisma";
import { HOUSE_AGENCY_ID } from "@/lib/agencies/constants";
import { monthWindow } from "./month";
import type { MonthFacts } from "./types";

/**
 * Google Maps grid numbers for a Monthly highlights month, from the imported
 * SEO Utils runs of the client's CONFIRMED grid links (house clients only).
 * Per location (at most 3, most keywords first): the last run inside the month
 * vs the last run inside the month before. When both exist, both numbers use
 * only the keywords the two runs share, so a keyword edit doesn't fake a move.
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

function lastRunIn(reportId: number, start: string, end: string): Promise<Run | null> {
  return prisma.mapGridRun.findFirst({
    where: { source: "SEO_UTILS", reportId, ranAt: { gte: new Date(`${start}T00:00:00Z`), lt: new Date(`${end}T00:00:00Z`) } },
    orderBy: { ranAt: "desc" },
    select: { pointCount: true, keywords: { select: { keyword: true, avgRank: true, top3: true } } },
  });
}

export async function mapFacts(clientAccountId: string | null, month: string): Promise<MonthFacts["maps"]> {
  if (!clientAccountId) return null;
  const client = await prisma.clientAccount.findUnique({ where: { id: clientAccountId }, select: { agencyId: true } });
  if (client?.agencyId !== HOUSE_AGENCY_ID) return null;

  const links = await prisma.seoUtilsLink.findMany({
    where: { kind: "GRID", status: "CONFIRMED", clientAccountId },
    select: { sourceKey: true, label: true, keywordCount: true },
  });
  links.sort((a, b) => b.keywordCount - a.keywordCount);

  const w = monthWindow(month);
  const locations: Location[] = [];
  for (const link of links) {
    if (locations.length >= MAX_LOCATIONS) break;
    const reportId = Number(link.sourceKey);
    if (!Number.isInteger(reportId)) continue;
    const cur = await lastRunIn(reportId, w.currentStart, w.currentEnd);
    if (!cur || cur.keywords.length === 0) continue;
    const pri = await lastRunIn(reportId, w.priorStart, w.priorEnd);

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

    locations.push({
      label: link.label,
      avgRank: { current: now.avgRank, prior: before?.avgRank ?? null },
      top3Share: { current: now.top3Share, prior: before?.top3Share ?? null },
      movers,
    });
  }
  return locations.length ? { locations } : null;
}
