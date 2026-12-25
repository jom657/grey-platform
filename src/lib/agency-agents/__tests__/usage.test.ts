import { FakeUsageTable } from './fake-usage-table'

const agencyFindUnique = jest.fn()
const settingsUpsert = jest.fn()
const usageFindUnique = jest.fn()
const usageUpsert = jest.fn()
const usageUpdate = jest.fn()
const usageUpdateMany = jest.fn()
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    agency: { findUnique: (...a: unknown[]) => agencyFindUnique(...a) },
    systemSettings: { upsert: (...a: unknown[]) => settingsUpsert(...a) },
    agentUsage: {
      findUnique: (...a: unknown[]) => usageFindUnique(...a),
      upsert: (...a: unknown[]) => usageUpsert(...a),
      update: (...a: unknown[]) => usageUpdate(...a),
      updateMany: (...a: unknown[]) => usageUpdateMany(...a),
    },
  },
}))

import { addAgentRunSeconds, agentImageCap, agentRunCapBlock, agentUsageSummary, recordAgentRun, releaseAgentImage, releaseAgentRun, reserveAgentImage, teamAgentUsage, usageMonth } from '../usage'

const MSG = "Your agency has used this month's agent runs."
const NOW = new Date('2026-12-09T10:00:00Z')

beforeEach(() => {
  jest.resetAllMocks()
  settingsUpsert.mockResolvedValue({ agentDefaultMonthlyRunCap: 200, agentDefaultMonthlyImageCap: 100 })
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

describe('releaseAgentRun', () => {
  const OTHER_MONTH = new Date('2027-01-01T00:00:05Z')
  let table: FakeUsageTable
  beforeEach(() => {
    table = new FakeUsageTable()
    usageUpsert.mockImplementation(table.upsert)
    usageUpdateMany.mockImplementation(table.updateMany)
  })

  it('takes one run off the month it was counted in, for that agency only', async () => {
    for (const id of ['a', 'b']) await recordAgentRun(id, 0, NOW)
    await recordAgentRun('a', 0, OTHER_MONTH)
    await releaseAgentRun('a', NOW)
    expect([table.row('a', '2026-12')?.runs, table.row('b', '2026-12')?.runs, table.row('a', '2027-01')?.runs]).toEqual([0, 1, 1])
    // One conditional UPDATE, no read before it.
    expect(table.updateManyCalls).toEqual([
      { where: { agencyId: 'a', month: '2026-12', runs: { gt: 0 } }, data: { runs: { decrement: 1 } } },
    ])
  })

  it('never goes below 0 and makes no row', async () => {
    table.set('a', '2026-12', { runs: 0, runSeconds: 30 })
    await releaseAgentRun('a', NOW)
    await releaseAgentRun('b', NOW)
    expect(table.row('a', '2026-12')).toMatchObject({ runs: 0, runSeconds: 30 })
    expect(table.row('b', '2026-12')).toBeUndefined()
  })
})

describe('agentUsageSummary', () => {
  it('returns runs and the cap, null cap for the house', async () => {
    agencyFindUnique.mockResolvedValue({ kind: 'WHITE_LABEL', agentMonthlyRunCap: null })
    usageFindUnique.mockResolvedValue({ runs: 7, images: 3 })
    expect(await agentUsageSummary('a', NOW)).toEqual({ runs: 7, cap: 200, images: 3, imageCap: 100 })
    agencyFindUnique.mockResolvedValue({ kind: 'HOUSE', agentMonthlyRunCap: null })
    expect(await agentUsageSummary('h', NOW)).toEqual({ runs: 7, cap: null, images: 3, imageCap: null })
  })
})

describe('image cap', () => {
  it('house agency has no image cap', async () => {
    agencyFindUnique.mockResolvedValue({ kind: 'HOUSE', agentMonthlyImageCap: 1 })
    expect(await agentImageCap('h')).toBeNull()
  })

  it('default image cap is 100, an override wins, an unknown agency gets the default', async () => {
    agencyFindUnique.mockResolvedValue({ kind: 'WHITE_LABEL', agentMonthlyImageCap: null })
    expect(await agentImageCap('a')).toBe(100)
    agencyFindUnique.mockResolvedValue({ kind: 'WHITE_LABEL', agentMonthlyImageCap: 7 })
    expect(await agentImageCap('a')).toBe(7)
    agencyFindUnique.mockResolvedValue(null)
    expect(await agentImageCap('ghost')).toBe(100)
  })

  it('reserve refuses at the cap', async () => {
    agencyFindUnique.mockResolvedValue({ kind: 'WHITE_LABEL', agentMonthlyImageCap: null })
    usageUpdateMany.mockResolvedValue({ count: 0 })
    expect(await reserveAgentImage('a', 'AGENCY', NOW)).toBe(false)
    expect(usageUpdateMany).toHaveBeenCalledWith({
      where: { agencyId: 'a', month: '2026-12', images: { lt: 100 } },
      data: { images: { increment: 1 } },
    })
    usageUpdateMany.mockResolvedValue({ count: 1 })
    expect(await reserveAgentImage('a', 'AGENCY', NOW)).toBe(true)
  })

  it('the house agency increments without a condition', async () => {
    agencyFindUnique.mockResolvedValue({ kind: 'HOUSE', agentMonthlyImageCap: null })
    expect(await reserveAgentImage('h', 'AGENCY', NOW)).toBe(true)
    expect(usageUpdateMany).not.toHaveBeenCalled()
    expect(usageUpdate).toHaveBeenCalledWith({
      where: { agencyId_month: { agencyId: 'h', month: '2026-12' } },
      data: { images: { increment: 1 } },
    })
  })

  it('two concurrent reserves for the last slot let only one through', async () => {
    agencyFindUnique.mockResolvedValue({ kind: 'WHITE_LABEL', agentMonthlyImageCap: 5 })
    // A fake row: the conditional update is atomic, like the database's single UPDATE.
    let images = 4
    usageUpdateMany.mockImplementation(async (a: { where: { images: { lt: number } } }) => {
      await Promise.resolve()
      if (images < a.where.images.lt) {
        images++
        return { count: 1 }
      }
      return { count: 0 }
    })
    const results = await Promise.all([reserveAgentImage('a', 'AGENCY', NOW), reserveAgentImage('a', 'AGENCY', NOW)])
    expect(results.filter(Boolean)).toHaveLength(1)
    expect(images).toBe(5)
  })

  it('release never goes below zero', async () => {
    await releaseAgentImage('a', 'AGENCY', NOW)
    expect(usageUpdateMany).toHaveBeenCalledWith({
      where: { agencyId: 'a', month: '2026-12', images: { gt: 0 } },
      data: { images: { decrement: 1 } },
    })
  })
})

describe('images of a TEAM run', () => {
  let table: FakeUsageTable
  beforeEach(() => {
    table = new FakeUsageTable()
    usageUpsert.mockImplementation(table.upsert)
    usageUpdate.mockImplementation(table.update)
    usageUpdateMany.mockImplementation(table.updateMany)
    usageFindUnique.mockImplementation(table.findUnique)
    agencyFindUnique.mockResolvedValue({ kind: 'WHITE_LABEL', agentMonthlyImageCap: 5 })
  })
  const row = () => table.row('a', '2026-12')

  it('go to teamImages, with no cap', async () => {
    table.set('a', '2026-12', { images: 5, teamImages: 900 })
    expect(await reserveAgentImage('a', 'TEAM', NOW)).toBe(true)
    expect(row()).toMatchObject({ images: 5, teamImages: 901 })
    // The agency itself is still at its cap.
    expect(await reserveAgentImage('a', 'AGENCY', NOW)).toBe(false)
  })

  it('are counted when the agency has no row yet this month', async () => {
    expect(await reserveAgentImage('a', 'TEAM', NOW)).toBe(true)
    expect(row()).toMatchObject({ runs: 0, runSeconds: 0, images: 0, teamImages: 1 })
  })

  it.each([
    ['TEAM', { images: 3, teamImages: 1 }],
    ['AGENCY', { images: 2, teamImages: 2 }],
  ] as const)('a released %s image comes off its own column only', async (access, left) => {
    table.set('a', '2026-12', { images: 3, teamImages: 2 })
    await releaseAgentImage('a', access, NOW)
    expect(row()).toMatchObject(left)
  })

  it('release never goes below zero', async () => {
    table.set('a', '2026-12', { images: 3 })
    await releaseAgentImage('a', 'TEAM', NOW)
    expect(row()).toMatchObject({ images: 3, teamImages: 0 })
  })

  it("the summary an agency reads has only the agency's own numbers", async () => {
    table.set('a', '2026-12', { runs: 2, images: 1, teamImages: 40, teamDataSpendUsd: 9 })
    expect(await agentUsageSummary('a', NOW)).toEqual({ runs: 2, cap: 200, images: 1, imageCap: 5 })
  })

  it("our team's own use is read apart, in cents; 0 in a month without any", async () => {
    table.set('a', '2026-12', { images: 1, dataSpendUsd: 5, teamImages: 4, teamDataSpendUsd: 1.2049 })
    expect(await teamAgentUsage('a', NOW)).toEqual({ images: 4, dataUsd: 1.2 })
    expect(await teamAgentUsage('b', NOW)).toEqual({ images: 0, dataUsd: 0 })
  })
})
