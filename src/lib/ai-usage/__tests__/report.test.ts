const groupBy = jest.fn()
const findMany = jest.fn()
const clientFindMany = jest.fn()
const agencyFindMany = jest.fn()
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    aiUsageEvent: { groupBy: (...a: unknown[]) => groupBy(...a), findMany: (...a: unknown[]) => findMany(...a) },
    clientAccount: { findMany: (...a: unknown[]) => clientFindMany(...a) },
    agency: { findMany: (...a: unknown[]) => agencyFindMany(...a) },
  },
}))

import { agencyUsageReport, platformUsageReport, withoutCost, monthRange } from '../report'

const g = (extra: Record<string, unknown>, n: number, input: number, out = 0, write = 0, cost = 0.1, read = 0) => ({
  ...extra,
  _count: { _all: n },
  _sum: { inputTokens: input, outputTokens: out, cacheWriteTokens: write, cacheReadTokens: read, costUsd: cost },
})

beforeEach(() => {
  jest.clearAllMocks()
  clientFindMany.mockResolvedValue([])
  agencyFindMany.mockResolvedValue([])
})

describe('monthRange', () => {
  it('is a UTC month and falls back on junk', () => {
    expect(monthRange('2026-12')).toEqual({ gte: new Date('2026-12-01T00:00:00Z'), lt: new Date('2027-01-01T00:00:00Z') })
    expect(monthRange('nope').gte.getUTCDate()).toBe(1)
  })
})

describe('agencyUsageReport', () => {
  it('groups by agent, client and source; tokens exclude cache reads', async () => {
    groupBy.mockImplementation(async (a: { by: string[] }) => {
      if (a.by[0] === 'agentKey') return [g({ agentKey: 'seo' }, 2, 100, 50, 50, 0.2, 9000), g({ agentKey: null }, 1, 10)]
      if (a.by[0] === 'clientAccountId') return [g({ clientAccountId: 'c1' }, 2, 100, 50, 50), g({ clientAccountId: null }, 1, 10)]
      return [g({ source: 'agent-chat' }, 2, 200), g({ source: 'brain-fill' }, 1, 10)]
    })
    clientFindMany.mockResolvedValue([{ id: 'c1', businessName: 'Acme Plumbing' }])
    const r = await agencyUsageReport('A', '2026-12')
    expect(r.totals).toMatchObject({ calls: 3, tokens: 210 })
    expect(r.byAgent.map((x) => x.label)).toEqual(['SEO', 'Other'])
    expect(r.byAgent[0]).toMatchObject({ tokens: 200, cacheReads: 9000 })
    expect(r.byClient.map((x) => x.name)).toEqual(['Acme Plumbing', 'Agency-wide'])
    // every read is scoped to the agency and the month
    for (const call of groupBy.mock.calls) expect(call[0].where.agencyId).toBe('A')
    expect(clientFindMany.mock.calls[0][0].where).toMatchObject({ agencyId: 'A' })
  })

  it('keeps the top 10 clients and sums the rest into Other', async () => {
    const clients = Array.from({ length: 13 }, (_, i) => g({ clientAccountId: `c${i}` }, 1, 1000 - i))
    groupBy.mockImplementation(async (a: { by: string[] }) => (a.by[0] === 'clientAccountId' ? clients : []))
    clientFindMany.mockResolvedValue(clients.map((c, i) => ({ id: `c${i}`, businessName: `Client ${i}` })))
    const r = await agencyUsageReport('A', '2026-12')
    expect(r.byClient).toHaveLength(11)
    expect(r.byClient[0].name).toBe('Client 0')
    const other = r.byClient[10]
    expect(other).toMatchObject({ name: 'Other', calls: 3, tokens: 990 + 989 + 988 })
    expect(clientFindMany.mock.calls[0][0].where.id.in).toHaveLength(10)
  })
})

describe('platformUsageReport', () => {
  it('labels a null agency Platform and names the heaviest calls', async () => {
    groupBy.mockImplementation(async (a: { by: string[] }) =>
      a.by[0] === 'agencyId' ? [g({ agencyId: 'A' }, 1, 500), g({ agencyId: null }, 1, 50)] : [g({ source: 'x' }, 2, 550)],
    )
    findMany.mockResolvedValue([
      { id: 'e1', createdAt: new Date('2026-12-02T10:00:00Z'), agencyId: 'A', clientAccountId: 'c1', agentKey: 'seo', source: 'agent-chat',
        inputTokens: 5, outputTokens: 10, cacheWriteTokens: 20, cacheReadTokens: 99, costUsd: null },
    ])
    agencyFindMany.mockResolvedValue([{ id: 'A', name: 'Alpha' }])
    clientFindMany.mockResolvedValue([{ id: 'c1', businessName: 'Acme' }])
    const r = await platformUsageReport('2026-12')
    expect(r.byAgency.map((x) => x.name)).toEqual(['Alpha', 'Platform'])
    expect(r.heaviest[0]).toMatchObject({ agencyName: 'Alpha', clientName: 'Acme', tokens: 35, cacheReads: 99, costUsd: 0 })
    expect(findMany.mock.calls[0][0].take).toBe(20)
  })

  it('narrows to one agency', async () => {
    groupBy.mockResolvedValue([])
    findMany.mockResolvedValue([])
    await platformUsageReport('2026-12', 'B')
    expect(groupBy.mock.calls[0][0].where.agencyId).toBe('B')
  })
})

describe("our team's runs", () => {
  // Two events of the same agency, client and agent: only the source tells them apart.
  const events = [
    { agencyId: 'A', clientAccountId: 'c1', agentKey: 'assistant', source: 'agent-chat', tokens: 100 },
    { agencyId: 'A', clientAccountId: 'c1', agentKey: 'assistant', source: 'agent-chat-team', tokens: 5000 },
    { agencyId: 'A', clientAccountId: 'c2', agentKey: 'assistant', source: 'agent-chat-team', tokens: 7000 },
    { agencyId: 'A', clientAccountId: 'c2', agentKey: null, source: 'brain-fill-team', tokens: 50 },
  ]
  type Where = { agencyId?: string; source?: { notIn: string[] } }
  const matching = (w: Where) =>
    events.filter((e) => (!w.agencyId || e.agencyId === w.agencyId) && !w.source?.notIn.includes(e.source))

  beforeEach(() => {
    groupBy.mockImplementation(async ({ by, where }: { by: [keyof (typeof events)[number]]; where: Where }) => {
      const sums = new Map<unknown, { calls: number; tokens: number }>()
      for (const e of matching(where)) {
        const s = sums.get(e[by[0]]) ?? { calls: 0, tokens: 0 }
        sums.set(e[by[0]], { calls: s.calls + 1, tokens: s.tokens + e.tokens })
      }
      return [...sums].map(([k, s]) => g({ [by[0]]: k }, s.calls, s.tokens))
    })
    findMany.mockImplementation(async ({ where }: { where: Where }) =>
      matching(where).map((e, i) => ({ ...e, id: `e${i}`, createdAt: new Date('2026-12-02T10:00:00Z'), inputTokens: e.tokens, outputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0, costUsd: 1 })),
    )
    clientFindMany.mockResolvedValue([{ id: 'c1', businessName: 'Acme' }, { id: 'c2', businessName: 'Team only client' }])
  })

  it("agencyUsageReport leaves out our team's chats and Brain fills; platformUsageReport has them", async () => {
    const own = await agencyUsageReport('A', '2026-12')
    expect(own.totals).toMatchObject({ calls: 1, tokens: 100 })
    expect(own.bySource.map((r) => [r.source, r.tokens])).toEqual([['agent-chat', 100]])
    expect(own.byAgent.map((r) => [r.agentKey, r.tokens])).toEqual([['assistant', 100]])
    expect(own.byClient.map((r) => [r.name, r.tokens])).toEqual([['Acme', 100]])

    for (const agencyId of [undefined, 'A']) {
      const all = await platformUsageReport('2026-12', agencyId)
      expect(all.totals).toMatchObject({ calls: 4, tokens: 12_150 })
      expect(all.byAgency).toEqual([expect.objectContaining({ agencyId: 'A', tokens: 12_150 })])
      expect(all.bySource.map((r) => [r.source, r.tokens])).toEqual([['agent-chat-team', 12_000], ['agent-chat', 100], ['brain-fill-team', 50]])
      expect(all.heaviest.map((r) => r.source)).toContain('agent-chat-team')
    }
  })
})

describe('website builds', () => {
  it("are missing from the agency's report and present on the platform's", async () => {
    const usage = [g({ source: 'agent-chat' }, 1, 100), g({ source: 'website' }, 1, 5000)]
    groupBy.mockImplementation(async ({ by, where }: { by: string[]; where: { source?: { notIn: string[] } } }) =>
      by[0] === 'source' ? usage.filter((u) => !where.source?.notIn.includes((u as unknown as { source: string }).source)) : [],
    )
    findMany.mockResolvedValue([])
    const sources = (r: { bySource: { source: string }[] }) => r.bySource.map((s) => s.source)
    expect(sources(await agencyUsageReport('A', '2026-12'))).toEqual(['agent-chat'])
    expect(sources(await platformUsageReport('2026-12', 'A'))).toEqual(['website', 'agent-chat'])
    // The counts per agent and per client leave them out too.
    for (const [call] of groupBy.mock.calls.slice(0, 3)) expect(call.where.source.notIn).toContain('website')
  })
})

describe('withoutCost', () => {
  it('removes every costUsd key', () => {
    const row = { calls: 1, tokens: 2, cacheReads: 0, costUsd: 3 }
    const out = withoutCost({
      totals: row,
      byAgent: [{ agentKey: 'seo', label: 'SEO', ...row }],
      byClient: [{ clientAccountId: null, name: 'Agency-wide', ...row }],
      bySource: [{ source: 's', ...row }],
    })
    expect(JSON.stringify(out)).not.toContain('costUsd')
    expect(out.totals.tokens).toBe(2)
    expect(JSON.stringify(out)).not.toContain('bySource')
  })
})
