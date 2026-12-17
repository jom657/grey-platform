// Usage reports over AiUsageEvent: one agency's month (portal) and the whole platform's month (team).
// Aggregation is Prisma groupBy only. A report for an agency only ever reads rows with that agencyId,
// and client names are looked up with the agencyId in the where, so another agency's client can't leak.
import prisma from '@/lib/prisma'
import { AGENT_LABELS, type AgentKey } from '@/lib/agency-agents/brain-profile'
import { usageMonth } from '@/lib/agency-agents/usage'
import { TEAM_SOURCES } from './usage'

export type UsageTotals = { calls: number; tokens: number; cacheReads: number; costUsd: number }

export type AgencyUsageReport = {
  totals: UsageTotals
  byAgent: Array<{ agentKey: string; label: string } & UsageTotals>
  byClient: Array<{ clientAccountId: string | null; name: string } & UsageTotals>
  bySource: Array<{ source: string } & UsageTotals>
}

export type PlatformUsageReport = {
  totals: UsageTotals
  byAgency: Array<{ agencyId: string | null; name: string } & UsageTotals>
  bySource: Array<{ source: string } & UsageTotals>
  heaviest: Array<
    {
      id: string
      createdAt: string
      agencyName: string
      source: string
      agentKey: string | null
      clientName: string | null
    } & UsageTotals
  >
}

/** The report with the dollar figures removed (not zeroed) and no per-source rows: what an agency user may see. */
type NoCost<T> = Omit<T, 'costUsd'>
export type AgencyUsageView = {
  totals: NoCost<UsageTotals> & { costUsd?: number }
  byAgent: Array<{ agentKey: string; label: string } & NoCost<UsageTotals> & { costUsd?: number }>
  byClient: Array<{ clientAccountId: string | null; name: string } & NoCost<UsageTotals> & { costUsd?: number }>
}

export const TOP_CLIENTS = 10
export const HEAVIEST_CALLS = 20
export const AGENCY_WIDE = 'Agency-wide'
export const PLATFORM = 'Platform'
export const OTHER = 'Other'
const REMOVED_CLIENT = 'Removed client'

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/

/** `[start, end)` of a UTC `YYYY-MM`. Anything else falls back to the current month. */
export function monthRange(month: string): { gte: Date; lt: Date } {
  const m = MONTH_RE.test(month) ? month : usageMonth()
  const y = Number(m.slice(0, 4))
  const mo = Number(m.slice(5, 7))
  return { gte: new Date(Date.UTC(y, mo - 1, 1)), lt: new Date(Date.UTC(y, mo, 1)) }
}

const SUMS = {
  inputTokens: true,
  outputTokens: true,
  cacheReadTokens: true,
  cacheWriteTokens: true,
  costUsd: true,
} as const

type Group = {
  _count: { _all: number }
  _sum: {
    inputTokens: number | null
    outputTokens: number | null
    cacheReadTokens: number | null
    cacheWriteTokens: number | null
    costUsd: number | null
  }
}

function totalsOf(g: Group): UsageTotals {
  const s = g._sum
  return {
    calls: g._count._all,
    tokens: (s.inputTokens ?? 0) + (s.outputTokens ?? 0) + (s.cacheWriteTokens ?? 0),
    cacheReads: s.cacheReadTokens ?? 0,
    costUsd: s.costUsd ?? 0,
  }
}

function addTotals(a: UsageTotals, b: UsageTotals): UsageTotals {
  return {
    calls: a.calls + b.calls,
    tokens: a.tokens + b.tokens,
    cacheReads: a.cacheReads + b.cacheReads,
    costUsd: a.costUsd + b.costUsd,
  }
}

const ZERO: UsageTotals = { calls: 0, tokens: 0, cacheReads: 0, costUsd: 0 }
const sumAll = (rows: UsageTotals[]) => rows.reduce(addTotals, ZERO)
const byTokens = (a: UsageTotals, b: UsageTotals) => b.tokens - a.tokens

function sourceRows(groups: Array<Group & { source: string }>) {
  return groups.map((g) => ({ source: g.source, ...totalsOf(g) })).sort(byTokens)
}

/**
 * One agency's own usage for a UTC month. Only rows with this agencyId are read, and our team's
 * chats and Brain fills on its clients are left out for every viewer (the platform report has them).
 */
export async function agencyUsageReport(agencyId: string, month: string): Promise<AgencyUsageReport> {
  const where = { agencyId, source: { notIn: TEAM_SOURCES }, createdAt: monthRange(month) }
  const [agents, clients, sources] = await Promise.all([
    prisma.aiUsageEvent.groupBy({ by: ['agentKey'], where, _count: { _all: true }, _sum: SUMS }),
    prisma.aiUsageEvent.groupBy({ by: ['clientAccountId'], where, _count: { _all: true }, _sum: SUMS }),
    prisma.aiUsageEvent.groupBy({ by: ['source'], where, _count: { _all: true }, _sum: SUMS }),
  ])

  const bySource = sourceRows(sources)

  const byAgent = agents
    .map((g) => {
      const key = g.agentKey
      return {
        agentKey: key ?? '',
        label: key ? (AGENT_LABELS[key as AgentKey] ?? key) : OTHER,
        ...totalsOf(g),
      }
    })
    .sort(byTokens)

  const ranked = clients.map((g) => ({ clientAccountId: g.clientAccountId, ...totalsOf(g) })).sort(byTokens)
  // Agency-wide usage (no client) is its own row; the top 10 is counted among real clients.
  const agencyWide = ranked.find((r) => r.clientAccountId === null)
  const real = ranked.filter((r) => r.clientAccountId !== null)
  const top = real.slice(0, TOP_CLIENTS)
  const rest = real.slice(TOP_CLIENTS)

  const ids = top.map((r) => r.clientAccountId as string)
  const named = ids.length
    ? await prisma.clientAccount.findMany({ where: { agencyId, id: { in: ids } }, select: { id: true, businessName: true } })
    : []
  const nameById = new Map(named.map((c) => [c.id, c.businessName]))

  const byClient: AgencyUsageReport['byClient'] = top.map((r) => ({
    ...r,
    name: nameById.get(r.clientAccountId as string) ?? REMOVED_CLIENT,
  }))
  if (rest.length) byClient.push({ clientAccountId: null, name: OTHER, ...sumAll(rest) })
  if (agencyWide) byClient.push({ ...agencyWide, name: AGENCY_WIDE })

  return { totals: sumAll(bySource), byAgent, byClient, bySource }
}

/** The whole platform's usage for a UTC month, optionally narrowed to one agency. For the team only. */
export async function platformUsageReport(month: string, agencyId?: string): Promise<PlatformUsageReport> {
  const where = { ...(agencyId ? { agencyId } : {}), createdAt: monthRange(month) }
  const [agencies, sources, heavy] = await Promise.all([
    prisma.aiUsageEvent.groupBy({ by: ['agencyId'], where, _count: { _all: true }, _sum: SUMS }),
    prisma.aiUsageEvent.groupBy({ by: ['source'], where, _count: { _all: true }, _sum: SUMS }),
    // Heaviest by dollar estimate (a sum of the three token kinds can't be ordered in the database).
    prisma.aiUsageEvent.findMany({
      where,
      orderBy: [{ costUsd: { sort: 'desc', nulls: 'last' } }, { outputTokens: 'desc' }],
      take: HEAVIEST_CALLS,
    }),
  ])

  const agencyIds = [...new Set([...agencies.map((g) => g.agencyId), ...heavy.map((e) => e.agencyId)])].filter(
    (x): x is string => !!x,
  )
  const clientIds = [...new Set(heavy.map((e) => e.clientAccountId).filter((x): x is string => !!x))]
  const [agencyRows, clientRows] = await Promise.all([
    agencyIds.length ? prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } }) : [],
    clientIds.length
      ? prisma.clientAccount.findMany({ where: { id: { in: clientIds } }, select: { id: true, businessName: true } })
      : [],
  ])
  const agencyName = new Map(agencyRows.map((a) => [a.id, a.name]))
  const clientName = new Map(clientRows.map((c) => [c.id, c.businessName]))
  const nameOf = (id: string | null) => (id ? (agencyName.get(id) ?? 'Removed agency') : PLATFORM)

  const bySource = sourceRows(sources)
  return {
    totals: sumAll(bySource),
    byAgency: agencies.map((g) => ({ agencyId: g.agencyId, name: nameOf(g.agencyId), ...totalsOf(g) })).sort(byTokens),
    bySource,
    heaviest: heavy.map((e) => ({
      id: e.id,
      createdAt: e.createdAt.toISOString(),
      agencyName: nameOf(e.agencyId),
      source: e.source,
      agentKey: e.agentKey,
      clientName: e.clientAccountId ? (clientName.get(e.clientAccountId) ?? REMOVED_CLIENT) : null,
      calls: 1,
      tokens: e.inputTokens + e.outputTokens + e.cacheWriteTokens,
      cacheReads: e.cacheReadTokens,
      costUsd: e.costUsd ?? 0,
    })),
  }
}

/** Removes every `costUsd` key and the internal `bySource` (skill names) from an agency report, for an agency viewer. */
export function withoutCost(report: AgencyUsageReport): AgencyUsageView {
  const strip = <T extends UsageTotals>(row: T) => {
    const { costUsd: _cost, ...rest } = row
    void _cost
    return rest
  }
  return {
    totals: strip(report.totals),
    byAgent: report.byAgent.map(strip),
    byClient: report.byClient.map(strip),
  }
}
