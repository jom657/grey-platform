/**
 * @jest-environment node
 */
// Daily AI usage alerts. Prisma is an in-memory fake; notifyDiscord runs for real
// against a mocked fetch, so the OUTBOUND_MODE refusal is the real one.
type Usage = { id: string; agencyId: string; month: string; runs: number; teamImages: number; teamDataSpendUsd: number; capWarnedAt: Date | null }
type Ev = {
  id: string
  agencyId: string | null
  source: string
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  costUsd: number | null
  createdAt: Date
  alertedAt: Date | null
}

const usage: Usage[] = []
const events: Ev[] = []
const settings = { aiUsageBudgetAlertedOn: null as string | null }
const caps: Record<string, number | null> = {}

// So a query that filters on the source is seen by the tests.
type SourceFilter = { source?: { not: string } }
const sourceFits = (e: Ev, where: SourceFilter) => !where.source || e.source !== where.source.not

const prismaMock = {
  agentUsage: {
    // Read by the real agentUsageSummary, like agency.findUnique below.
    findUnique: jest.fn(async ({ where }: { where: { agencyId_month: { agencyId: string } } }) =>
      usage.find((u) => u.agencyId === where.agencyId_month.agencyId) ?? null,
    ),
    findMany: jest.fn(async ({ where }: { where: { month: string } }) =>
      usage.filter((u) => u.month === where.month && u.capWarnedAt === null && u.runs > 0),
    ),
    updateMany: jest.fn(async ({ where, data }: { where: { id: { in: string[] } }; data: { capWarnedAt: Date } }) => {
      for (const u of usage) if (where.id.in.includes(u.id)) u.capWarnedAt = data.capWarnedAt
      return { count: 0 }
    }),
  },
  aiUsageEvent: {
    findMany: jest.fn(
      async ({ where, take }: { where: SourceFilter & { createdAt: { gte: Date }; costUsd: { gte: number } }; take: number }) =>
        events
          .filter(
            (e) =>
              sourceFits(e, where) && e.createdAt >= where.createdAt.gte && e.alertedAt === null && (e.costUsd ?? -1) >= where.costUsd.gte,
          )
          .sort((a, b) => (b.costUsd ?? 0) - (a.costUsd ?? 0))
          .slice(0, take),
    ),
    count: jest.fn(
      async ({ where }: { where: SourceFilter & { createdAt: { gte: Date }; costUsd: { gte: number } } }) =>
        events.filter(
          (e) => sourceFits(e, where) && e.createdAt >= where.createdAt.gte && e.alertedAt === null && (e.costUsd ?? -1) >= where.costUsd.gte,
        ).length,
    ),
    updateMany: jest.fn(async ({ where, data }: { where: { id: { in: string[] } }; data: { alertedAt: Date } }) => {
      for (const e of events) if (where.id.in.includes(e.id)) e.alertedAt = data.alertedAt
      return { count: 0 }
    }),
    aggregate: jest.fn(async ({ where }: { where: SourceFilter & { createdAt: { gte: Date } } }) => ({
      _sum: { costUsd: events.filter((e) => sourceFits(e, where) && e.createdAt >= where.createdAt.gte).reduce((s, e) => s + (e.costUsd ?? 0), 0) },
    })),
  },
  systemSettings: {
    findUnique: jest.fn(async () => ({ aiUsageBudgetAlertedOn: settings.aiUsageBudgetAlertedOn })),
    upsert: jest.fn(async ({ update }: { update: { aiUsageBudgetAlertedOn: string } }) => {
      settings.aiUsageBudgetAlertedOn = update.aiUsageBudgetAlertedOn
      return {}
    }),
  },
  agency: {
    findUnique: jest.fn(async ({ where }: { where: { id: string } }) => ({
      kind: caps[where.id] === null ? 'HOUSE' : 'WHITE_LABEL',
      agentMonthlyRunCap: caps[where.id],
      agentMonthlyImageCap: 100,
    })),
    findMany: jest.fn(async () => [
      { id: 'agA', name: 'Alpha Agency' },
      { id: 'agB', name: 'Beta Agency' },
      { id: 'agH', name: 'House Agency' },
    ]),
  },
}
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: prismaMock, prisma: prismaMock }))

import { sendAiUsageAlerts } from '../alerts'

const NOW = new Date('2026-12-10T14:00:00.000Z')
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000)
const fetchMock = jest.fn(async () => ({ ok: true, status: 204 }) as Response)
const origEnv = process.env
let n = 0

function addUsage(agencyId: string, runs: number, cap: number | null, team = 0) {
  usage.push({ id: `u${++n}`, agencyId, month: '2026-12', runs, teamImages: team, teamDataSpendUsd: team, capWarnedAt: null })
  caps[agencyId] = cap
}
function addEvent(over: Partial<Ev> = {}): Ev {
  const e: Ev = {
    id: `e${++n}`,
    agencyId: 'agA',
    source: 'agent-chat',
    inputTokens: 1000,
    outputTokens: 500,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    costUsd: 0.1,
    createdAt: hoursAgo(2),
    alertedAt: null,
    ...over,
  }
  events.push(e)
  return e
}
const body = () => JSON.parse((fetchMock.mock.calls[0] as unknown as [string, { body: string }])[1].body)

beforeEach(() => {
  usage.length = 0
  events.length = 0
  for (const k of Object.keys(caps)) delete caps[k]
  settings.aiUsageBudgetAlertedOn = null
  n = 0
  fetchMock.mockClear()
  prismaMock.aiUsageEvent.aggregate.mockClear()
  global.fetch = fetchMock as unknown as typeof fetch
  process.env = {
    ...origEnv,
    OUTBOUND_MODE: 'live',
    DISCORD_WEBHOOK_PLATFORM_HEALTH: 'https://discord.com/api/webhooks/health',
  }
  delete process.env.AI_USAGE_LARGE_CALL_USD
  delete process.env.AI_USAGE_WEEKLY_BUDGET_USD
})
afterAll(() => {
  process.env = origEnv
})

describe('sendAiUsageAlerts', () => {
  it('sends nothing when nothing is due', async () => {
    addUsage('agA', 2, 10)
    addEvent()
    expect(await sendAiUsageAlerts(NOW)).toEqual({ sent: false, nearCap: 0, largeCalls: 0, overBudget: false })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('alerts an agency at 80% of its cap, once', async () => {
    addUsage('agA', 8, 10)
    addUsage('agB', 7, 10)
    const r = await sendAiUsageAlerts(NOW)
    expect(r).toMatchObject({ sent: true, nearCap: 1, largeCalls: 0 })
    const text: string = body().content
    expect(text).toContain('**AI usage**')
    expect(text).toContain('Alpha Agency: 8 of 10 runs used')
    expect(text).not.toContain('Beta Agency')
    expect(usage[0].capWarnedAt).toEqual(NOW)
    expect(usage[1].capWarnedAt).toBeNull()
    fetchMock.mockClear()
    expect((await sendAiUsageAlerts(NOW)).sent).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("ignores our team's numbers in the cap warning", async () => {
    addUsage('agA', 7, 10, 500)
    addUsage('agB', 0, 10, 500)
    expect((await sendAiUsageAlerts(NOW)).nearCap).toBe(0)
  })

  it("covers our team's runs in large calls and the weekly budget", async () => {
    process.env.AI_USAGE_WEEKLY_BUDGET_USD = '5'
    addEvent({ source: 'agent-chat-team', costUsd: 6.5 })
    expect(await sendAiUsageAlerts(NOW)).toMatchObject({ sent: true, nearCap: 0, largeCalls: 1, overBudget: true })
    expect(body().content).toContain('Alpha Agency, agent-chat-team:')
  })

  it('skips the house agency (no cap)', async () => {
    addUsage('agH', 500, null)
    expect((await sendAiUsageAlerts(NOW)).sent).toBe(false)
  })

  it('alerts a large call once and ignores old or small ones', async () => {
    const big = addEvent({ costUsd: 6.5, inputTokens: 18_000, outputTokens: 200 })
    addEvent({ costUsd: 9, createdAt: hoursAgo(60) })
    addEvent({ costUsd: 4.99 })
    const r = await sendAiUsageAlerts(NOW)
    expect(r).toMatchObject({ sent: true, largeCalls: 1, nearCap: 0 })
    expect(body().content).toContain('Alpha Agency, agent-chat: ≈ $6.50, 18.2k tokens')
    expect(big.alertedAt).toEqual(NOW)
    expect(events[1].alertedAt).toBeNull()
    expect((await sendAiUsageAlerts(NOW)).sent).toBe(false)
  })

  it('lists at most 10 large calls', async () => {
    for (let i = 0; i < 12; i++) addEvent({ costUsd: 10 + i })
    const r = await sendAiUsageAlerts(NOW)
    expect(r.largeCalls).toBe(10)
    expect(events.filter((e) => e.alertedAt).length).toBe(10)
    expect(body().content.length).toBeLessThanOrEqual(1900)
    expect(body().content).toContain('…and 2 more')
    // the two unlisted calls carry over to the next run
    expect(events.filter((e) => !e.alertedAt).map((e) => e.costUsd)).toEqual([10, 11])
  })

  it('lists at most 15 near-cap agencies, marks only those and says how many more', async () => {
    for (let i = 0; i < 18; i++) addUsage(`ag${i}`, 9, 10)
    const r = await sendAiUsageAlerts(NOW)
    expect(r.nearCap).toBe(15)
    const text: string = body().content
    expect(text.split('\n').filter((l) => l.includes('9 of 10 runs used')).length).toBe(15)
    expect(text).toContain('…and 3 more')
    expect(usage.filter((u) => u.capWarnedAt).length).toBe(15)
    expect(usage.slice(15).every((u) => u.capWarnedAt === null)).toBe(true)
  })

  it('keeps the message under the limit and marks only rows it lists', async () => {
    for (let i = 0; i < 15; i++) addUsage(`ag${i}`, 9, 10)
    for (let i = 0; i < 10; i++) addEvent({ costUsd: 10 + i, source: 'x'.repeat(200) })
    process.env.AI_USAGE_WEEKLY_BUDGET_USD = '1'
    const r = await sendAiUsageAlerts(NOW)
    const text: string = body().content
    expect(text.length).toBeLessThanOrEqual(1900)
    expect(text).toContain('**Weekly budget**')
    const listed = text.split('\n').filter((l) => l.startsWith('- ') && l.includes('tokens')).length
    expect(r.largeCalls).toBe(listed)
    expect(events.filter((e) => e.alertedAt).length).toBe(listed)
  })

  it('falls back to 5 dollars when AI_USAGE_LARGE_CALL_USD is zero or negative', async () => {
    for (const v of ['0', '-3']) {
      events.length = 0
      process.env.AI_USAGE_LARGE_CALL_USD = v
      addEvent({ costUsd: 0.5 })
      addEvent({ costUsd: 5.5 })
      expect((await sendAiUsageAlerts(NOW)).largeCalls).toBe(1)
    }
  })

  it('falls back to 5 dollars when AI_USAGE_LARGE_CALL_USD is invalid', async () => {
    process.env.AI_USAGE_LARGE_CALL_USD = 'abc'
    addEvent({ costUsd: 5.5 })
    addEvent({ costUsd: 4 })
    expect((await sendAiUsageAlerts(NOW)).largeCalls).toBe(1)
  })

  it('uses a valid AI_USAGE_LARGE_CALL_USD', async () => {
    process.env.AI_USAGE_LARGE_CALL_USD = '1'
    addEvent({ costUsd: 1.5 })
    expect((await sendAiUsageAlerts(NOW)).largeCalls).toBe(1)
  })

  it('does no budget check when the budget is unset', async () => {
    addEvent({ costUsd: 4 })
    await sendAiUsageAlerts(NOW)
    expect(prismaMock.aiUsageEvent.aggregate).not.toHaveBeenCalled()
  })

  it('alerts when the last 7 days pass the budget, at most once per UTC day', async () => {
    process.env.AI_USAGE_WEEKLY_BUDGET_USD = '10'
    addEvent({ costUsd: 4, createdAt: hoursAgo(100) })
    addEvent({ costUsd: 4, createdAt: hoursAgo(30) })
    addEvent({ costUsd: 4, createdAt: hoursAgo(3) })
    const r = await sendAiUsageAlerts(NOW)
    expect(r).toMatchObject({ sent: true, overBudget: true })
    expect(body().content).toContain('over the ≈ $10.00 budget')
    expect(settings.aiUsageBudgetAlertedOn).toBe('2026-12-10')
    fetchMock.mockClear()
    expect((await sendAiUsageAlerts(NOW)).sent).toBe(false)
    const next = new Date('2026-12-11T14:00:00.000Z')
    expect((await sendAiUsageAlerts(next)).overBudget).toBe(true)
  })

  it('does not alert at or under the budget', async () => {
    process.env.AI_USAGE_WEEKLY_BUDGET_USD = '10'
    addEvent({ costUsd: 4 })
    expect((await sendAiUsageAlerts(NOW)).sent).toBe(false)
  })

  it('sends one message with a section per kind', async () => {
    process.env.AI_USAGE_WEEKLY_BUDGET_USD = '1'
    addUsage('agA', 9, 10)
    addEvent({ costUsd: 7 })
    await sendAiUsageAlerts(NOW)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const text: string = body().content
    expect(text).toContain('**Near the monthly run cap**')
    expect(text).toContain('**Large calls**')
    expect(text).toContain('**Weekly budget**')
  })

  it('marks nothing when Discord refuses (OUTBOUND_MODE=off)', async () => {
    process.env.OUTBOUND_MODE = 'off'
    process.env.AI_USAGE_WEEKLY_BUDGET_USD = '1'
    addUsage('agA', 9, 10)
    addEvent({ costUsd: 7 })
    const r = await sendAiUsageAlerts(NOW)
    expect(r).toMatchObject({ sent: false, nearCap: 1, largeCalls: 1, overBudget: true })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(usage[0].capWarnedAt).toBeNull()
    expect(events[0].alertedAt).toBeNull()
    expect(settings.aiUsageBudgetAlertedOn).toBeNull()
  })

  it('marks nothing when there is no webhook', async () => {
    delete process.env.DISCORD_WEBHOOK_PLATFORM_HEALTH
    addEvent({ costUsd: 7 })
    expect((await sendAiUsageAlerts(NOW)).sent).toBe(false)
    expect(events[0].alertedAt).toBeNull()
  })
})
