const agencyFindUnique = jest.fn()
const settingsUpsert = jest.fn()
const usageFindUnique = jest.fn()
const usageUpsert = jest.fn()
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    agency: { findUnique: (...a: unknown[]) => agencyFindUnique(...a) },
    systemSettings: { upsert: (...a: unknown[]) => settingsUpsert(...a) },
    agentUsage: {
      findUnique: (...a: unknown[]) => usageFindUnique(...a),
      upsert: (...a: unknown[]) => usageUpsert(...a),
    },
  },
}))

import { addAgentRunSeconds, agentRunCapBlock, agentUsageSummary, recordAgentRun, usageMonth } from '../usage'

const MSG = "Your agency has used this month's agent runs."
const NOW = new Date('2026-12-09T10:00:00Z')

beforeEach(() => {
  jest.resetAllMocks()
  settingsUpsert.mockResolvedValue({ agentDefaultMonthlyRunCap: 200 })
})

describe('usageMonth', () => {
  it('is the UTC year-month', () => {
    expect(usageMonth(new Date('2026-12-31T23:30:00Z'))).toBe('2026-12')
    expect(usageMonth(new Date('2027-01-01T00:00:00Z'))).toBe('2027-01')
  })
})

describe('agentRunCapBlock', () => {
  it('never blocks the house agency', async () => {
    agencyFindUnique.mockResolvedValue({ kind: 'HOUSE', agentMonthlyRunCap: 1 })
    usageFindUnique.mockResolvedValue({ runs: 999 })
    expect(await agentRunCapBlock('h', NOW)).toBeNull()
  })

  it('uses the default cap of 200 when there is no override', async () => {
    agencyFindUnique.mockResolvedValue({ kind: 'WHITE_LABEL', agentMonthlyRunCap: null })
    usageFindUnique.mockResolvedValue({ runs: 199 })
    expect(await agentRunCapBlock('a', NOW)).toBeNull()
    usageFindUnique.mockResolvedValue({ runs: 200 })
    expect(await agentRunCapBlock('a', NOW)).toBe(MSG)
  })

  it('blocks at an override of 5', async () => {
    agencyFindUnique.mockResolvedValue({ kind: 'WHITE_LABEL', agentMonthlyRunCap: 5 })
    usageFindUnique.mockResolvedValue({ runs: 4 })
    expect(await agentRunCapBlock('a', NOW)).toBeNull()
    usageFindUnique.mockResolvedValue({ runs: 5 })
    expect(await agentRunCapBlock('a', NOW)).toBe(MSG)
  })

  it('applies the default cap to an unknown agency (never unlimited)', async () => {
    agencyFindUnique.mockResolvedValue(null)
    usageFindUnique.mockResolvedValue({ runs: 200 })
    expect(await agentRunCapBlock('ghost', NOW)).toBe(MSG)
    usageFindUnique.mockResolvedValue({ runs: 3 })
    expect(await agentRunCapBlock('ghost', NOW)).toBeNull()
  })

  it('treats no usage row as zero runs', async () => {
    agencyFindUnique.mockResolvedValue({ kind: 'WHITE_LABEL', agentMonthlyRunCap: 5 })
    usageFindUnique.mockResolvedValue(null)
    expect(await agentRunCapBlock('a', NOW)).toBeNull()
  })
})

describe('recordAgentRun / addAgentRunSeconds', () => {
  it('upserts on agencyId_month, incrementing runs and runSeconds', async () => {
    await recordAgentRun('a', 12, NOW)
    expect(usageUpsert).toHaveBeenCalledWith({
      where: { agencyId_month: { agencyId: 'a', month: '2026-12' } },
      create: { agencyId: 'a', month: '2026-12', runs: 1, runSeconds: 12 },
      update: { runs: { increment: 1 }, runSeconds: { increment: 12 } },
    })
  })

  it('addAgentRunSeconds increments runSeconds and not runs', async () => {
    await addAgentRunSeconds('a', 30, NOW)
    const arg = usageUpsert.mock.calls[0][0]
    expect(arg.where).toEqual({ agencyId_month: { agencyId: 'a', month: '2026-12' } })
    expect(arg.update).toEqual({ runSeconds: { increment: 30 } })
    expect(arg.create).toMatchObject({ runs: 0, runSeconds: 30 })
  })
})

describe('agentUsageSummary', () => {
  it('returns runs and the cap, null cap for the house', async () => {
    agencyFindUnique.mockResolvedValue({ kind: 'WHITE_LABEL', agentMonthlyRunCap: null })
    usageFindUnique.mockResolvedValue({ runs: 7 })
    expect(await agentUsageSummary('a', NOW)).toEqual({ runs: 7, cap: 200 })
    agencyFindUnique.mockResolvedValue({ kind: 'HOUSE', agentMonthlyRunCap: null })
    expect(await agentUsageSummary('h', NOW)).toEqual({ runs: 7, cap: null })
  })
})
