import prisma from '@/lib/prisma'

export const CAP_REACHED_MESSAGE = "Your agency has used this month's agent runs."

/** The UTC month, `YYYY-MM`, that usage is counted in. */
export function usageMonth(now: Date = new Date()): string {
  return now.toISOString().slice(0, 7)
}

async function capFor(agencyId: string): Promise<{ house: boolean; cap: number | null }> {
  const agency = await prisma.agency.findUnique({
    where: { id: agencyId },
    select: { kind: true, agentMonthlyRunCap: true },
  })
  if (!agency || agency.kind === 'HOUSE') return { house: agency?.kind === 'HOUSE', cap: null }
  if (agency.agentMonthlyRunCap !== null && agency.agentMonthlyRunCap !== undefined) {
    return { house: false, cap: agency.agentMonthlyRunCap }
  }
  const s = await prisma.systemSettings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton' }, update: {} })
  return { house: false, cap: s.agentDefaultMonthlyRunCap }
}

async function runsThisMonth(agencyId: string, now: Date): Promise<number> {
  const row = await prisma.agentUsage.findUnique({
    where: { agencyId_month: { agencyId, month: usageMonth(now) } },
    select: { runs: true },
  })
  return row?.runs ?? 0
}

/** Why this agency can't start another run this month, or null. The house agency has no cap. */
export async function agentRunCapBlock(agencyId: string, now: Date = new Date()): Promise<string | null> {
  const { cap } = await capFor(agencyId)
  if (cap === null) return null
  return (await runsThisMonth(agencyId, now)) >= cap ? CAP_REACHED_MESSAGE : null
}

/** Counts one run and adds its seconds. */
export async function recordAgentRun(agencyId: string, runSeconds: number, now: Date = new Date()): Promise<void> {
  const month = usageMonth(now)
  await prisma.agentUsage.upsert({
    where: { agencyId_month: { agencyId, month } },
    create: { agencyId, month, runs: 1, runSeconds },
    update: { runs: { increment: 1 }, runSeconds: { increment: runSeconds } },
  })
}

/** Adds seconds to this month's row without counting another run (the run was counted when it started). */
export async function addAgentRunSeconds(agencyId: string, seconds: number, now: Date = new Date()): Promise<void> {
  const month = usageMonth(now)
  await prisma.agentUsage.upsert({
    where: { agencyId_month: { agencyId, month } },
    create: { agencyId, month, runs: 0, runSeconds: seconds },
    update: { runSeconds: { increment: seconds } },
  })
}

export async function agentUsageSummary(
  agencyId: string,
  now: Date = new Date(),
): Promise<{ runs: number; cap: number | null }> {
  const [{ cap }, runs] = await Promise.all([capFor(agencyId), runsThisMonth(agencyId, now)])
  return { runs, cap }
}
