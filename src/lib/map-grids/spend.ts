import prisma from "@/lib/prisma";

/** Team only: platform scans of the agency's clients this UTC month that made paid calls, and what they cost. */
export async function agencyMapGridSpend(agencyId: string, now: Date = new Date()): Promise<{ usd: number; scans: number }> {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  const r = await prisma.mapGridRun.aggregate({
    where: { source: "PLATFORM", grid: { clientAccount: { agencyId } }, ranAt: { gte: start, lt: end }, costUsd: { gt: 0 } },
    _sum: { costUsd: true },
    _count: { _all: true },
  });
  return { usd: Math.round((r._sum.costUsd ?? 0) * 100) / 100, scans: r._count._all };
}
