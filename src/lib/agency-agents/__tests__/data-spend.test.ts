import { FakeUsageTable } from './fake-usage-table'

const mockTable = new FakeUsageTable()
const agencies = new Map<string, { kind: string; agentMonthlyDataCapUsd: number | null }>()

jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    agency: { findUnique: async ({ where }: { where: { id: string } }) => agencies.get(where.id) ?? null },
    systemSettings: { upsert: async () => ({ agentDefaultMonthlyDataCapUsd: 20 }) },
    get agentUsage() {
      return mockTable
    },
  },
}))

import { DATA_CAP_REACHED, agencyDataSpend, reserveDataSpend, settleDataSpend } from '../data-spend'
import { dataCapFor } from '../usage'

const NOW = new Date('2026-12-09T10:00:00Z')
const MONTH = '2026-12'
const { updateManyCalls } = mockTable
const row = (a: string) => mockTable.row(a, MONTH)!
const setSpend = (a: string, usd: number) => mockTable.set(a, MONTH, { dataSpendUsd: usd })

beforeEach(() => {
  mockTable.rows.clear()
  agencies.clear()
  updateManyCalls.length = 0
  agencies.set('agB', { kind: 'WHITE_LABEL', agentMonthlyDataCapUsd: null })
  agencies.set('agency_magnet', { kind: 'HOUSE', agentMonthlyDataCapUsd: 1 })
})

describe('dataCapFor', () => {
  it('default cap is 20 when the agency has no override', async () => {
    expect(await dataCapFor('agB')).toEqual({ capUsd: 20 })
  })
  it('uses the agency override, including 0', async () => {
    agencies.set('agB', { kind: 'WHITE_LABEL', agentMonthlyDataCapUsd: 5 })
    expect(await dataCapFor('agB')).toEqual({ capUsd: 5 })
    agencies.set('agB', { kind: 'WHITE_LABEL', agentMonthlyDataCapUsd: 0 })
    expect(await dataCapFor('agB')).toEqual({ capUsd: 0 })
  })
  it('house agency has no cap', async () => {
    expect(await dataCapFor('agency_magnet')).toEqual({ capUsd: null })
  })
  it('unknown agency gets the default cap, not unlimited', async () => {
    expect(await dataCapFor('nope')).toEqual({ capUsd: 20 })
  })
})

describe('reserveDataSpend', () => {
  it('house agency is uncapped but its spend is recorded', async () => {
    expect(await reserveDataSpend('agency_magnet', 'AGENCY', 0.075, NOW)).toEqual({ ok: true, month: MONTH })
    expect(row('agency_magnet').dataSpendUsd).toBeCloseTo(0.075)
  })
  it('reserves and returns the month it reserved against', async () => {
    expect(await reserveDataSpend('agB', 'AGENCY', 0.075, NOW)).toEqual({ ok: true, month: MONTH })
    expect(row('agB').dataSpendUsd).toBeCloseTo(0.075)
  })
  it('refuses a reservation that would pass the cap', async () => {
    setSpend('agB', 19.95)
    expect(await reserveDataSpend('agB', 'AGENCY', 0.075, NOW)).toEqual({ ok: false, error: DATA_CAP_REACHED })
    expect(row('agB').dataSpendUsd).toBe(19.95)
  })
  it('allows a reservation that lands exactly on the cap', async () => {
    setSpend('agB', 19.925)
    expect(await reserveDataSpend('agB', 'AGENCY', 0.075, NOW)).toMatchObject({ ok: true })
  })
  it('a cap of 0 refuses every paid call', async () => {
    agencies.set('agB', { kind: 'WHITE_LABEL', agentMonthlyDataCapUsd: 0 })
    expect(await reserveDataSpend('agB', 'AGENCY', 0.075, NOW)).toEqual({ ok: false, error: DATA_CAP_REACHED })
    expect(row('agB').dataSpendUsd).toBe(0)
  })
  it('only one of two concurrent reservations fits the last of the cap', async () => {
    setSpend('agB', 19.9)
    const r = await Promise.all([reserveDataSpend('agB', 'AGENCY', 0.075, NOW), reserveDataSpend('agB', 'AGENCY', 0.075, NOW)])
    expect(r.filter((x) => x.ok)).toHaveLength(1)
    expect(row('agB').dataSpendUsd).toBeCloseTo(19.975)
  })
  it('check and reserve are one conditional statement (no read before write)', async () => {
    await reserveDataSpend('agB', 'AGENCY', 0.075, NOW)
    expect(updateManyCalls).toHaveLength(1)
    expect(updateManyCalls[0].where).toEqual({ agencyId: 'agB', month: MONTH, dataSpendUsd: { lte: 19.925 } })
    expect(updateManyCalls[0].data).toEqual({ dataSpendUsd: { increment: 0.075 } })
  })
  it('keeps floating point out of the cap check', async () => {
    await reserveDataSpend('agB', 'AGENCY', 0.1, NOW)
    expect(updateManyCalls[0].where.dataSpendUsd).toEqual({ lte: 19.9 })
  })
})

describe('settleDataSpend', () => {
  it('replaces the estimate with the real cost', async () => {
    await reserveDataSpend('agB', 'AGENCY', 0.075, NOW)
    await settleDataSpend('agB', 'AGENCY', 0.075, 0.05, MONTH)
    expect(row('agB').dataSpendUsd).toBeCloseTo(0.05)
  })
  it('0 refunds the reservation', async () => {
    await reserveDataSpend('agB', 'AGENCY', 0.075, NOW)
    await settleDataSpend('agB', 'AGENCY', 0.075, 0, MONTH)
    expect(row('agB').dataSpendUsd).toBeCloseTo(0)
  })
  it.each([NaN, Infinity, -1])('a bad actual (%p) keeps the reservation', async (bad) => {
    await reserveDataSpend('agB', 'AGENCY', 0.075, NOW)
    await settleDataSpend('agB', 'AGENCY', 0.075, bad, MONTH)
    expect(row('agB').dataSpendUsd).toBeCloseTo(0.075)
  })
  it('settles against the reserved month even after the month rolls over', async () => {
    const r = await reserveDataSpend('agB', 'AGENCY', 0.075, new Date('2026-12-31T23:59:59Z'))
    expect(r).toEqual({ ok: true, month: '2026-12' })
    await settleDataSpend('agB', 'AGENCY', 0.075, 0.05, '2026-12')
    expect(mockTable.row('agB', '2027-01')).toBeUndefined()
    expect(row('agB').dataSpendUsd).toBeCloseTo(0.05)
  })
})

describe('a TEAM run', () => {
  it('data spend goes to teamDataSpendUsd, with no cap', async () => {
    setSpend('agB', 20) // the agency's own money is used up
    expect(await reserveDataSpend('agB', 'TEAM', 50, NOW)).toEqual({ ok: true, month: MONTH })
    expect(row('agB')).toMatchObject({ dataSpendUsd: 20, teamDataSpendUsd: 50 })
  })
  it('is counted when the agency has no row yet this month', async () => {
    await reserveDataSpend('agB', 'TEAM', 0.09, NOW)
    await reserveDataSpend('agB', 'TEAM', 0.09, NOW)
    expect(row('agB')).toMatchObject({ runs: 0, runSeconds: 0, dataSpendUsd: 0 })
    expect(row('agB').teamDataSpendUsd).toBeCloseTo(0.18)
  })
  it("leaves the agency's own cap for the agency", async () => {
    await reserveDataSpend('agB', 'TEAM', 500, NOW)
    expect(await reserveDataSpend('agB', 'AGENCY', 19, NOW)).toMatchObject({ ok: true })
    expect(await reserveDataSpend('agB', 'AGENCY', 2, NOW)).toEqual({ ok: false, error: DATA_CAP_REACHED })
  })
  it.each([
    ['settled at the real cost', 0.05],
    ['refunded', 0],
  ])('a reservation %s changes only the team column', async (_name, actual) => {
    setSpend('agB', 3)
    await reserveDataSpend('agB', 'TEAM', 0.09, NOW)
    await settleDataSpend('agB', 'TEAM', 0.09, actual, MONTH)
    expect(row('agB').dataSpendUsd).toBe(3)
    expect(row('agB').teamDataSpendUsd).toBeCloseTo(actual)
  })
  it('a settle that finds no row makes one with only the team column', async () => {
    await settleDataSpend('agB', 'TEAM', 0.05, 0.09, MONTH)
    expect(row('agB').dataSpendUsd).toBe(0)
    expect(row('agB').teamDataSpendUsd).toBeCloseTo(0.04)
  })
  it('settles on the reserved month after the month rolls over', async () => {
    const r = await reserveDataSpend('agB', 'TEAM', 0.09, new Date('2026-12-31T23:59:59Z'))
    if (!r.ok) throw new Error('refused')
    await settleDataSpend('agB', 'TEAM', 0.09, 0.05, r.month)
    expect(mockTable.row('agB', '2027-01')).toBeUndefined()
    expect(row('agB').teamDataSpendUsd).toBeCloseTo(0.05)
  })
})

describe('agencyDataSpend', () => {
  it("is the agency's own spend only", async () => {
    mockTable.set('agB', MONTH, { dataSpendUsd: 1, teamDataSpendUsd: 40 })
    expect(await agencyDataSpend('agB', NOW)).toEqual({ usd: 1, capUsd: 20 })
  })
  it('rounds to cents and returns the cap', async () => {
    setSpend('agB', 3.456)
    expect(await agencyDataSpend('agB', NOW)).toEqual({ usd: 3.46, capUsd: 20 })
  })
  it('is zero with no row, and null cap for the house', async () => {
    expect(await agencyDataSpend('agency_magnet', NOW)).toEqual({ usd: 0, capUsd: null })
  })
})
