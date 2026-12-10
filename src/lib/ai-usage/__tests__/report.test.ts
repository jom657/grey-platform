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
