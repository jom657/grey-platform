/**
 * @jest-environment node
 */
import { readFileSync } from 'fs'
import { join } from 'path'

jest.mock('@/lib/prisma', () => ({ __esModule: true, default: {} }))

type Row = { id: string; agencyId: string }
const CLIENTS: Row[] = [
  { id: 'cM1', agencyId: 'agency_magnet' },
  { id: 'cM2', agencyId: 'agency_magnet' },
  { id: 'cB1', agencyId: 'agB' },
]
const calls: { model: string; agencyId: string; args: Record<string, unknown> }[] = []
const DELIVERABLES = [
  { id: 'd1', access: 'AGENCY', kind: 'BLOG_POST', title: 'T', agentKey: 'content', createdAt: new Date('2026-12-01'), body: 'SECRET BODY' },
  { id: 'dT', access: 'TEAM', kind: 'PLAN', title: 'Our own plan', agentKey: 'assistant', createdAt: new Date('2026-11-30'), body: 'SECRET BODY' },
]
const POSTS = [{ title: 'P', wpUrl: 'https://x.test/p', publishedAt: new Date('2026-11-01') }]
jest.mock('@/lib/tenant/db', () => ({
  tenantDb: (agencyId: string) => ({
    clientAccount: {
      findFirst: (args: { where: Record<string, unknown> }) =>
        Promise.resolve(CLIENTS.find((r) => r.agencyId === agencyId && r.id === args.where.id) ?? null),
    },
    agentDeliverable: {
      findMany: (args: Record<string, unknown>) => {
        calls.push({ model: 'agentDeliverable', agencyId, args })
        const { access } = args.where as { access?: string }
        return Promise.resolve(DELIVERABLES.filter((d) => !access || d.access === access))
      },
    },
    blogPost: {
      findMany: (args: Record<string, unknown>) => {
        calls.push({ model: 'blogPost', agencyId, args })
        return Promise.resolve(POSTS)
      },
    },
  }),
}))

const loadClients = jest.fn()
jest.mock('@/lib/portal/analytics', () => ({
  loadPortalStoreClients: (...a: unknown[]) => loadClients(...a),
  withoutHighLevel: (c: unknown) => c,
  toPortalKpis: (k: Record<string, unknown>, cs: { sources: { kind: string }[] }[]) => {
    const has = (kind: string) => cs.some((c) => c.sources.some((s) => s.kind === kind))
    return { spend: has('GOOGLE_ADS') ? k.spend : 'not_connected', gscClicks: has('GOOGLE_GSC') ? k.gscClicks : 'not_connected', leads: 'not_connected' }
  },
}))
const readKpis = jest.fn()
const readTrends = jest.fn()
const readSearch = jest.fn()
jest.mock('@/lib/analytics-store/read', () => ({
  withStore: (_a: unknown, fn: (q: unknown) => unknown) => fn({}),
  platformLinks: (c: { sources: { kind: string }[] }) => {
    const has = (kind: string) => c.sources.some((s) => s.kind === kind)
    return { lsa: false, gbp: has('GOOGLE_GBP'), gsc: has('GOOGLE_GSC'), ga: has('GOOGLE_GA'), fb: false, googleAds: has('GOOGLE_ADS') }
  },
  storeAccessFor: () => ({ kind: 'tenant', agencyKey: 'k' }),
  readKpis: (...a: unknown[]) => readKpis(...a),
  readTrends: (...a: unknown[]) => readTrends(...a),
  readSearchAndProfile: (...a: unknown[]) => readSearch(...a),
}))
jest.mock('@/lib/analytics/window', () => {
  const actual = jest.requireActual('@/lib/analytics/window')
  return { resolveWindow: (k: string, now?: Date, custom?: unknown) => (k === 'custom' ? actual.resolveWindow(k, now, custom) : { key: k, days: 30 }) }
})
const mapGrids = jest.fn()
jest.mock('@/lib/portal/map-grids', () => ({ getPortalMapGrids: (...a: unknown[]) => mapGrids(...a) }))
const hasGrids = jest.fn()
jest.mock('@/lib/map-grids/feature', () => ({ agencyHasMapGrids: (...a: unknown[]) => hasGrids(...a) }))
const hasTasks = jest.fn()
const listTasks = jest.fn()
jest.mock('@/lib/agency-tasks/feature', () => ({ agencyHasTasks: (...a: unknown[]) => hasTasks(...a) }))
jest.mock('@/lib/agency-tasks/tasks', () => ({ listAgencyTasks: (...a: unknown[]) => listTasks(...a) }))

import { registerAgentDataTools } from '../mcp/data-tools'
import { CLIENT_SCOPE_REFUSAL, type RunContext } from '../run-context'

type Result = { content: { text: string }[]; isError?: boolean }
type Handler = (args: Record<string, unknown>) => Promise<Result>
function setup(agencyId: string, clientAccountId: string | null, access: RunContext['token']['access'] = 'AGENCY') {
  const handlers: Record<string, Handler> = {}
  const ctx: RunContext = {
    token: { agencyId, clientAccountId, chatId: 'c', agentKey: 'assistant', access, exp: Date.now() + 60000 },
    agency: { id: agencyId, kind: agencyId === 'agency_magnet' ? 'HOUSE' : 'WHITE_LABEL', name: 'N' },
  }
  registerAgentDataTools({ tool: (n: string, _d: string, _s: unknown, h: Handler) => { handlers[n] = h } } as never, ctx)
  return handlers
}
const body = (r: Result) => JSON.parse(r.content[0].text)

beforeEach(() => {
  calls.length = 0
  for (const m of [loadClients, readKpis, readTrends, readSearch, mapGrids, hasGrids, hasTasks, listTasks]) m.mockReset()
})

describe('scope refusals', () => {
  const tools = ['get_client_analytics', 'get_rankings', 'list_tasks', 'list_past_work']
  it.each(tools)('%s refuses agency B client for agency A token, with no reads', async (name) => {
    const r = await setup('agency_magnet', null)[name]({ clientAccountId: 'cB1' })
    expect(r.isError).toBe(true)
    expect(r.content[0].text).toBe(`Error: ${CLIENT_SCOPE_REFUSAL}`)
    expect(loadClients).not.toHaveBeenCalled()
    expect(mapGrids).not.toHaveBeenCalled()
    expect(listTasks).not.toHaveBeenCalled()
    expect(calls).toEqual([])
  })
  it.each(tools)('%s refuses a sibling client for a client-level token', async (name) => {
    const r = await setup('agency_magnet', 'cM1')[name]({ clientAccountId: 'cM2' })
    expect(r.content[0].text).toBe(`Error: ${CLIENT_SCOPE_REFUSAL}`)
  })
})

describe('get_client_analytics', () => {
  it('returns unavailable without tool:analytics', async () => {
    loadClients.mockResolvedValue(null)
    const r = body(await setup('agency_magnet', null).get_client_analytics({ clientAccountId: 'cM1' }))
    expect(r).toEqual({ state: 'unavailable', reason: "Analytics isn't connected for this client yet." })
    expect(loadClients).toHaveBeenCalledWith('agency_magnet', { clientId: 'cM1' })
  })
  it('returns unavailable without querying when no source is connected', async () => {
    loadClients.mockResolvedValue([{ id: 'cM1', sources: [] }])
    const r = body(await setup('agency_magnet', null).get_client_analytics({ clientAccountId: 'cM1' }))
    expect(r).toEqual({ state: 'unavailable', reason: "Analytics isn't connected for this client yet." })
    expect(readKpis).not.toHaveBeenCalled()
    expect(readTrends).not.toHaveBeenCalled()
  })
  it('a GSC-only client reads not_connected for spend, never 0, and trends keep only linked metrics', async () => {
    loadClients.mockResolvedValue([{ id: 'cM1', sources: [{ kind: 'GOOGLE_GSC' }] }])
    readKpis.mockResolvedValue({ spend: { current: 0 }, gscClicks: { current: 7 } })
    readTrends.mockResolvedValue({ series: { gscClicks: [1, 2], spend: [0, 0], sessions: [0] } })
    const r = body(await setup('agency_magnet', null).get_client_analytics({ clientAccountId: 'cM1', window: '7d' }))
    expect(r.state).toBe('ok')
    expect(r.window).toBe('7d')
    expect(r.kpis.spend).toBe('not_connected')
    expect(r.kpis.gscClicks).toEqual({ current: 7 })
    expect(r.trends.series).toEqual({ gscClicks: [1, 2] })
  })
  describe('custom dates', () => {
    const ready = () => {
      loadClients.mockResolvedValue([{ id: 'cM1', sources: [{ kind: 'GOOGLE_GSC' }] }])
      readKpis.mockResolvedValue({ spend: { current: 0 }, gscClicks: { current: 7 } })
      readTrends.mockResolvedValue({ series: { gscClicks: [1] } })
    }
    it('reads the given range and reports window custom with both dates', async () => {
      ready()
      const r = body(await setup('agency_magnet', null).get_client_analytics({ clientAccountId: 'cM1', startDate: '2026-11-01', endDate: '2026-11-30' }))
      expect(readKpis.mock.calls[0][2]).toMatchObject({ currentStart: '2026-11-01', currentEnd: '2026-12-01', priorStart: '2026-10-02', priorEnd: '2026-11-01' })
      expect(r.state).toBe('ok')
      expect(r.window).toBe('custom')
      expect(r.startDate).toBe('2026-11-01')
      expect(r.endDate).toBe('2026-11-30')
    })
    it('needs both dates or neither', async () => {
      ready()
      for (const args of [{ startDate: '2026-11-01' }, { endDate: '2026-11-30' }]) {
        const r = await setup('agency_magnet', null).get_client_analytics({ clientAccountId: 'cM1', ...args })
        expect(r.isError).toBe(true)
        expect(r.content[0].text).toBe('Error: Give both startDate and endDate, or neither.')
      }
      expect(readKpis).not.toHaveBeenCalled()
    })
    it("refuses an end date in the future, with no store read", async () => {
      ready()
      const r = await setup('agency_magnet', null).get_client_analytics({ clientAccountId: 'cM1', startDate: '2026-11-01', endDate: '2999-01-01' })
      expect(r.content[0].text).toBe("Error: The end date can't be in the future.")
      expect(loadClients).not.toHaveBeenCalled()
      expect(readKpis).not.toHaveBeenCalled()
    })
    it('refuses an impossible date such as month 13 as a normal error', async () => {
      ready()
      const r = await setup('agency_magnet', null).get_client_analytics({ clientAccountId: 'cM1', startDate: '2026-13-01', endDate: '2026-11-30' })
      expect(r.isError).toBe(true)
      expect(r.content[0].text).toBe('Error: Dates must be YYYY-MM-DD.')
      expect(readKpis).not.toHaveBeenCalled()
    })
    it('refuses more than 400 days', async () => {
      ready()
      const r = await setup('agency_magnet', null).get_client_analytics({ clientAccountId: 'cM1', startDate: '2024-01-01', endDate: '2025-06-01' })
      expect(r.content[0].text).toBe('Error: The range can be at most 400 days.')
      expect(readKpis).not.toHaveBeenCalled()
    })
    it('without dates the result has no custom fields', async () => {
      ready()
      const r = body(await setup('agency_magnet', null).get_client_analytics({ clientAccountId: 'cM1', window: '7d' }))
      expect(r.window).toBe('7d')
      expect(r).not.toHaveProperty('startDate')
    })
  })
  it('does not leak store errors', async () => {
    loadClients.mockResolvedValue([{ id: 'cM1', sources: [{ kind: 'GOOGLE_GSC' }] }])
    readKpis.mockRejectedValue(new Error('pg password=hunter2'))
    readTrends.mockResolvedValue({})
    const res = await setup('agency_magnet', null).get_client_analytics({ clientAccountId: 'cM1' })
    expect(body(res).state).toBe('unavailable')
    expect(res.content[0].text).not.toContain('hunter2')
  })
})

describe('get_rankings', () => {
  it('reports not_enabled without map grids and returns search queries', async () => {
    loadClients.mockResolvedValue([{ id: 'cM1', sources: [] }])
    readSearch.mockResolvedValue({ gsc: { topQueries: [{ query: 'roofer', clicks: 4, impressions: 90, position: 3.2, priorPosition: 5 }] }, gbp: null })
    mapGrids.mockResolvedValue([])
    hasGrids.mockResolvedValue(false)
    const r = body(await setup('agency_magnet', null).get_rankings({ clientAccountId: 'cM1' }))
    expect(r.mapGrids).toBe('not_enabled')
    expect(r.searchConsole).toEqual([{ query: 'roofer', position: 3.2, clicks: 4, impressions: 90 }])
  })
  it('returns grids when enabled, empty search when analytics is off', async () => {
    loadClients.mockResolvedValue(null)
    mapGrids.mockResolvedValue([])
    hasGrids.mockResolvedValue(true)
    const r = body(await setup('agency_magnet', null).get_rankings({ clientAccountId: 'cM1' }))
    expect(r).toEqual({ mapGrids: [], searchConsole: [] })
  })
  it('caps queries at 25', async () => {
    loadClients.mockResolvedValue([{ id: 'cM1', sources: [] }])
    readSearch.mockResolvedValue({ gsc: { topQueries: Array.from({ length: 40 }, (_, i) => ({ query: `q${i}`, clicks: 1, impressions: 1, position: 1 })) }, gbp: null })
    mapGrids.mockResolvedValue([])
    hasGrids.mockResolvedValue(true)
    const r = body(await setup('agency_magnet', null).get_rankings({ clientAccountId: 'cM1' }))
    expect(r.searchConsole).toHaveLength(25)
  })
  it('never references dataforseo', () => {
    const src = readFileSync(join(__dirname, '../mcp/data-tools.ts'), 'utf8')
    expect(src.toLowerCase()).not.toContain('dataforseo')
  })
})

describe('list_tasks', () => {
  it('refuses without tool:tasks', async () => {
    hasTasks.mockResolvedValue(false)
    const r = await setup('agency_magnet', null).list_tasks({ clientAccountId: 'cM1' })
    expect(r.isError).toBe(true)
    expect(r.content[0].text).toBe('Error: Tasks are off for this agency.')
    expect(listTasks).not.toHaveBeenCalled()
  })
  it('maps and caps tasks', async () => {
    hasTasks.mockResolvedValue(true)
    listTasks.mockResolvedValue(Array.from({ length: 150 }, (_, i) => ({
      id: `t${i}`, title: 'T', description: 'x', priority: 'HIGH', dueDate: null, columnName: 'To do', isDone: false, commentCount: 0,
    })))
    const r = body(await setup('agency_magnet', null).list_tasks({ clientAccountId: 'cM1', includeDone: true }))
    expect(listTasks).toHaveBeenCalledWith('agency_magnet', { clientAccountId: 'cM1', includeDone: true })
    expect(r.tasks).toHaveLength(100)
    expect(r.tasks[0]).toEqual({ id: 't0', title: 'T', dueDate: null, column: 'To do', isDone: false, priority: 'HIGH' })
  })
})

describe('list_past_work', () => {
  it('lists deliverables and published posts only, no bodies', async () => {
    const res = await setup('agency_magnet', null).list_past_work({ clientAccountId: 'cM1' })
    const r = body(res)
    expect(r.deliverables).toEqual([{ id: 'd1', kind: 'BLOG_POST', title: 'T', agentKey: 'content', createdAt: '2026-12-01T00:00:00.000Z' }])
    expect(r.publishedPosts).toEqual([{ title: 'P', url: 'https://x.test/p', publishedAt: '2026-11-01T00:00:00.000Z' }])
    expect(res.content[0].text).not.toContain('SECRET BODY')
    const d = calls.find((c) => c.model === 'agentDeliverable')!
    expect(d.args.take).toBe(50)
    expect(d.args.where).toEqual({ clientAccountId: 'cM1', access: 'AGENCY' })
    expect(calls.find((c) => c.model === 'blogPost')!.args.where).toEqual({ clientAccountId: 'cM1', status: 'PUBLISHED' })
  })
  it('list_past_work: an AGENCY run gets AGENCY deliverables only; a TEAM run gets both', async () => {
    for (const [agencyId, client] of [['agency_magnet', 'cM1'], ['agB', 'cB1']]) {
      const agency = await setup(agencyId, null).list_past_work({ clientAccountId: client })
      expect(body(agency).deliverables.map((d: { id: string }) => d.id)).toEqual(['d1'])
      expect(agency.content[0].text).not.toContain('Our own plan')
      const team = body(await setup(agencyId, null, 'TEAM').list_past_work({ clientAccountId: client }))
      expect(team.deliverables.map((d: { id: string }) => d.id)).toEqual(['d1', 'dT'])
    }
  })
})
