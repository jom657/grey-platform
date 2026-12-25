import type { AgentAccess } from '@prisma/client'
import prisma from '@/lib/prisma'
import { dataCapFor, usageMonth } from '@/lib/agency-agents/usage'

export const DATA_CAP_REACHED = "This month's keyword data limit for your agency has been reached."

const round6 = (n: number): number => Math.round(n * 1e6) / 1e6

/** The column a run's data spend is counted in: our team's runs apart from the agency's own. */
function spendColumn<T>(access: AgentAccess, value: T) {
  return access === 'TEAM' ? { teamDataSpendUsd: value } : { dataSpendUsd: value }
}

/**
 * Reserves `estimateUsd` against this month's data cap in one conditional UPDATE, so two
 * concurrent calls can't both pass a cap that only one fits under. The house agency is
 * uncapped but its spend is still recorded, and so is a TEAM run's, in its own column. Returns the
 * month it reserved against: pass it to `settleDataSpend` so a call spanning the end of a UTC month
 * settles on the same row.
 */
export async function reserveDataSpend(
  agencyId: string,
  access: AgentAccess,
  estimateUsd: number,
  now: Date = new Date(),
): Promise<{ ok: true; month: string } | { ok: false; error: string }> {
  const month = usageMonth(now)
  const est = Number.isFinite(estimateUsd) && estimateUsd > 0 ? round6(estimateUsd) : 0
  await prisma.agentUsage.upsert({
    where: { agencyId_month: { agencyId, month } },
    create: { agencyId, month, runs: 0, runSeconds: 0 },
    update: {},
  })
  const capUsd = access === 'TEAM' ? null : (await dataCapFor(agencyId)).capUsd
  if (capUsd === null) {
    await prisma.agentUsage.update({
      where: { agencyId_month: { agencyId, month } },
      data: spendColumn(access, { increment: est }),
    })
    return { ok: true, month }
  }
  const { count } = await prisma.agentUsage.updateMany({
    where: { agencyId, month, dataSpendUsd: { lte: round6(capUsd - est) } },
    data: { dataSpendUsd: { increment: est } },
  })
  return count === 1 ? { ok: true, month } : { ok: false, error: DATA_CAP_REACHED }
}

/**
 * Replaces the reservation with the real cost, at the `access` and on the month it was made with.
 * A bad `actualUsd` keeps the reservation as the cost.
 */
export async function settleDataSpend(
  agencyId: string,
  access: AgentAccess,
  reservedUsd: number,
  actualUsd: number,
  month: string,
): Promise<void> {
  const actual = Number.isFinite(actualUsd) && actualUsd >= 0 ? actualUsd : reservedUsd
  const delta = round6(actual - reservedUsd)
  if (delta === 0) return
  await prisma.agentUsage.upsert({
    where: { agencyId_month: { agencyId, month } },
    create: { agencyId, month, runs: 0, runSeconds: 0, ...spendColumn(access, Math.max(0, delta)) },
    update: spendColumn(access, { increment: delta }),
  })
}

/** The agency's own data spend this month (cents) and cap, for the team's usage card. */
export async function agencyDataSpend(
  agencyId: string,
  now: Date = new Date(),
): Promise<{ usd: number; capUsd: number | null }> {
  const [row, { capUsd }] = await Promise.all([
    prisma.agentUsage.findUnique({
      where: { agencyId_month: { agencyId, month: usageMonth(now) } },
      select: { dataSpendUsd: true },
    }),
    dataCapFor(agencyId),
  ])
  return { usd: Math.round((row?.dataSpendUsd ?? 0) * 100) / 100, capUsd }
}
