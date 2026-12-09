// Daily Discord alerts for AI usage: agencies near their run cap, single expensive
// calls, and the weekly spend. One message per run. Rows are marked as alerted only
// after notifyDiscordResult returns true, so OUTBOUND_MODE=off (or no webhook) leaves
// everything due for the next run (same pattern as the platform health digest).
import prisma from '@/lib/prisma'
import { notifyDiscordResult } from '@/lib/notifications/discord'
import { agentUsageSummary, usageMonth } from '@/lib/agency-agents/usage'
import { formatCost, formatTokens } from './format'
import { newTokens } from './usage'

const DAY_MS = 24 * 3_600_000
const NEAR_CAP = 0.8
const DEFAULT_LARGE_CALL_USD = 5
const MAX_LARGE_CALLS = 10

function numberEnv(name: string): number | null {
  const raw = process.env[name]
  if (raw === undefined || raw.trim() === '') return null
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? n : null
}

export async function sendAiUsageAlerts(
  now: Date = new Date(),
): Promise<{ sent: boolean; nearCap: number; largeCalls: number; overBudget: boolean }> {
  const none = { sent: false, nearCap: 0, largeCalls: 0, overBudget: false }
  const month = usageMonth(now)
  const today = now.toISOString().slice(0, 10)

  // Agencies at 80% or more of this month's run cap, not warned yet.
  const usageRows = await prisma.agentUsage.findMany({
    where: { month, capWarnedAt: null, runs: { gt: 0 } },
    select: { id: true, agencyId: true },
  })
  const near: { rowId: string; agencyId: string; runs: number; cap: number }[] = []
  for (const row of usageRows) {
    const { runs, cap } = await agentUsageSummary(row.agencyId, now)
    if (cap === null || cap <= 0) continue // house agency has no cap
    if (runs / cap >= NEAR_CAP) near.push({ rowId: row.id, agencyId: row.agencyId, runs, cap })
  }

  // Single expensive calls in the last 48 hours, not alerted yet.
  const threshold = numberEnv('AI_USAGE_LARGE_CALL_USD') ?? DEFAULT_LARGE_CALL_USD
  const large = await prisma.aiUsageEvent.findMany({
    where: { createdAt: { gte: new Date(now.getTime() - 2 * DAY_MS) }, alertedAt: null, costUsd: { gte: threshold } },
    orderBy: { costUsd: 'desc' },
    take: MAX_LARGE_CALLS,
  })

  // The last 7 days against the weekly budget, at most once per UTC day.
  const budget = numberEnv('AI_USAGE_WEEKLY_BUDGET_USD')
  let weekCost = 0
  let overBudget = false
  if (budget !== null) {
    const settings = await prisma.systemSettings.findUnique({
      where: { id: 'singleton' },
      select: { aiUsageBudgetAlertedOn: true },
    })
    if (settings?.aiUsageBudgetAlertedOn !== today) {
      const agg = await prisma.aiUsageEvent.aggregate({
        where: { createdAt: { gte: new Date(now.getTime() - 7 * DAY_MS) } },
        _sum: { costUsd: true },
      })
      weekCost = agg._sum.costUsd ?? 0
      overBudget = weekCost > budget
    }
  }

  if (near.length === 0 && large.length === 0 && !overBudget) return none

  const agencyIds = [
    ...new Set([...near.map((n) => n.agencyId), ...large.flatMap((e) => (e.agencyId ? [e.agencyId] : []))]),
  ]
  const agencies = agencyIds.length
    ? await prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } })
    : []
  const nameById = new Map(agencies.map((a) => [a.id, a.name]))
  const nameOf = (id: string | null) => (id && nameById.get(id)) || 'No agency'

  const lines: string[] = ['**AI usage**']
  if (near.length > 0) {
    lines.push('', '**Near the monthly run cap**')
    for (const n of near) lines.push(`- ${nameOf(n.agencyId)}: ${n.runs} of ${n.cap} runs used`)
  }
  if (large.length > 0) {
    lines.push('', '**Large calls**')
    for (const e of large) {
      lines.push(`- ${nameOf(e.agencyId)}, ${e.source}: ${formatCost(e.costUsd ?? 0)}, ${formatTokens(newTokens(e))} tokens`)
    }
  }
  if (overBudget && budget !== null) {
    lines.push('', '**Weekly budget**', `- Last 7 days ${formatCost(weekCost)}, over the ${formatCost(budget)} budget`)
  }

  const sent = await notifyDiscordResult('platform-health', { content: lines.join('\n').slice(0, 1900) })
  if (!sent) return { sent: false, nearCap: near.length, largeCalls: large.length, overBudget }

  if (near.length > 0) {
    await prisma.agentUsage.updateMany({ where: { id: { in: near.map((n) => n.rowId) } }, data: { capWarnedAt: now } })
  }
  if (large.length > 0) {
    await prisma.aiUsageEvent.updateMany({ where: { id: { in: large.map((e) => e.id) } }, data: { alertedAt: now } })
  }
  if (overBudget) {
    await prisma.systemSettings.upsert({
      where: { id: 'singleton' },
      create: { id: 'singleton', aiUsageBudgetAlertedOn: today },
      update: { aiUsageBudgetAlertedOn: today },
    })
  }
  return { sent: true, nearCap: near.length, largeCalls: large.length, overBudget }
}
