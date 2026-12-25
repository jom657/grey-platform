import type { AgentAccess } from '@prisma/client'
import prisma from '@/lib/prisma'

export const CAP_REACHED_MESSAGE = "Your agency has used this month's agent runs."

/** The UTC month, `YYYY-MM`, that usage is counted in. */
export function usageMonth(now: Date = new Date()): string {
  return now.toISOString().slice(0, 7)
}

const CAP_FIELDS = {
  run: { override: 'agentMonthlyRunCap', fallback: 'agentDefaultMonthlyRunCap' },
  data: { override: 'agentMonthlyDataCapUsd', fallback: 'agentDefaultMonthlyDataCapUsd' },
  image: { override: 'agentMonthlyImageCap', fallback: 'agentDefaultMonthlyImageCap' },
} as const

/**
 * An agency's monthly cap for one kind of metered use: the house agency has none (null), else the
 * agency's override, else the SystemSettings default. An unknown agency is not unlimited: it gets the default.
 */
export async function agencyMonthlyCap(agencyId: string, kind: keyof typeof CAP_FIELDS): Promise<number | null> {
  const f = CAP_FIELDS[kind]
  const agency = (await prisma.agency.findUnique({
    where: { id: agencyId },
    select: { kind: true, [f.override]: true },
  })) as ({ kind: string } & Record<string, number | null | undefined | string>) | null
  if (agency?.kind === 'HOUSE') return null
  const own = agency?.[f.override]
  if (typeof own === 'number') return own
  const s = (await prisma.systemSettings.upsert({
    where: { id: 'singleton' },
    create: { id: 'singleton' },
    update: {},
  })) as unknown as Record<string, number>
  return s[f.fallback]
}

async function capFor(agencyId: string): Promise<{ cap: number | null }> {
  return { cap: await agencyMonthlyCap(agencyId, 'run') }
}

/** The monthly keyword/SERP data cap in dollars. The house agency has none; an unknown agency gets the default (fails closed). */
export async function dataCapFor(agencyId: string): Promise<{ capUsd: number | null }> {
  return { capUsd: await agencyMonthlyCap(agencyId, 'data') }
}

export const IMAGE_CAP_REACHED = "Your agency has used this month's images."

/** The monthly image cap: null for the house agency, else the override, else the default (100); an unknown agency gets the default. */
export async function agentImageCap(agencyId: string): Promise<number | null> {
  return agencyMonthlyCap(agencyId, 'image')
}

/** The column a run's images are counted in: our team's runs apart from the agency's own. */
function imageColumn<T>(access: AgentAccess, value: T) {
  return access === 'TEAM' ? { teamImages: value } : { images: value }
}

/**
 * Counts one image against this month's cap in a single conditional UPDATE, so two concurrent
 * calls can't both take the last slot. The house agency is counted without a condition, and so is
 * a TEAM run, in its own column. Returns false when the cap is reached.
 */
export async function reserveAgentImage(agencyId: string, access: AgentAccess, now: Date = new Date()): Promise<boolean> {
  const month = usageMonth(now)
  await prisma.agentUsage.upsert({
    where: { agencyId_month: { agencyId, month } },
    create: { agencyId, month, runs: 0, runSeconds: 0 },
    update: {},
  })
  const cap = access === 'TEAM' ? null : await agentImageCap(agencyId)
  if (cap === null) {
    await prisma.agentUsage.update({
      where: { agencyId_month: { agencyId, month } },
      data: imageColumn(access, { increment: 1 }),
    })
    return true
  }
  const { count } = await prisma.agentUsage.updateMany({
    where: { agencyId, month, images: { lt: cap } },
    data: { images: { increment: 1 } },
  })
  return count === 1
}

/**
 * Gives a reservation back (the image wasn't made). Never goes below 0. Pass the `access` and `now`
 * it was reserved with, so it comes off the same column and month.
 */
export async function releaseAgentImage(agencyId: string, access: AgentAccess, now: Date = new Date()): Promise<void> {
  await prisma.agentUsage.updateMany({
    where: { agencyId, month: usageMonth(now), ...imageColumn(access, { gt: 0 }) },
    data: imageColumn(access, { decrement: 1 }),
  })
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

/**
 * Gives a counted run back (it was refused before it started). Never goes below 0. Pass the `now` it
 * was counted with, so it comes off the same month.
 */
export async function releaseAgentRun(agencyId: string, now: Date = new Date()): Promise<void> {
  await prisma.agentUsage.updateMany({
    where: { agencyId, month: usageMonth(now), runs: { gt: 0 } },
    data: { runs: { decrement: 1 } },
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

/** The agency's own runs and images this month. Agency users read this, so our team's columns stay out. */
export async function agentUsageSummary(
  agencyId: string,
  now: Date = new Date(),
): Promise<{ runs: number; cap: number | null; images: number; imageCap: number | null }> {
  const [{ cap }, imageCap, row] = await Promise.all([
    capFor(agencyId),
    agentImageCap(agencyId),
    prisma.agentUsage.findUnique({
      where: { agencyId_month: { agencyId, month: usageMonth(now) } },
      select: { runs: true, images: true },
    }),
  ])
  return { runs: row?.runs ?? 0, cap, images: row?.images ?? 0, imageCap }
}

/** Our team's own images and keyword data dollars (cents) on this agency this month. For team viewers only. */
export async function teamAgentUsage(agencyId: string, now: Date = new Date()): Promise<{ images: number; dataUsd: number }> {
  const row = await prisma.agentUsage.findUnique({
    where: { agencyId_month: { agencyId, month: usageMonth(now) } },
    select: { teamImages: true, teamDataSpendUsd: true },
  })
  return { images: row?.teamImages ?? 0, dataUsd: Math.round((row?.teamDataSpendUsd ?? 0) * 100) / 100 }
}
