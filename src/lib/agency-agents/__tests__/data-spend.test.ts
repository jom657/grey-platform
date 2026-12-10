/* eslint-disable @typescript-eslint/no-explicit-any -- jest mock of the prisma delegate */
type Row = { agencyId: string; month: string; dataSpendUsd: number }
const rows = new Map<string, Row>()
const agencies = new Map<string, { kind: string; agentMonthlyDataCapUsd: number | null }>()
const updateManyCalls: Array<{ where: Record<string, unknown>; data: Record<string, unknown> }> = []

const key = (a: string, m: string) => `${a}|${m}`

jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    agency: { findUnique: async ({ where }: { where: { id: string } }) => agencies.get(where.id) ?? null },
    systemSettings: { upsert: async () => ({ agentDefaultMonthlyDataCapUsd: 20 }) },
    agentUsage: {
      upsert: async ({ where, create, update }: any) => {
        const k = key(where.agencyId_month.agencyId, where.agencyId_month.month)
        const row = rows.get(k)
        if (!row) {
          rows.set(k, { agencyId: create.agencyId, month: create.month, dataSpendUsd: create.dataSpendUsd ?? 0 })
        } else if (update.dataSpendUsd?.increment !== undefined) {
          row.dataSpendUsd += update.dataSpendUsd.increment
        }
        return rows.get(k)
      },
      update: async ({ where, data }: any) => {
        const row = rows.get(key(where.agencyId_month.agencyId, where.agencyId_month.month))!
        row.dataSpendUsd += data.dataSpendUsd.increment
        return row
      },
      // One synchronous check-and-increment, like a single conditional SQL UPDATE.
      updateMany: async (args: any) => {
        updateManyCalls.push(args)
        const row = rows.get(key(args.where.agencyId, args.where.month))
        if (!row || !(row.dataSpendUsd <= args.where.dataSpendUsd.lte)) return { count: 0 }
        row.dataSpendUsd += args.data.dataSpendUsd.increment
        return { count: 1 }
      },
      findUnique: async ({ where }: any) =>
        rows.get(key(where.agencyId_month.agencyId, where.agencyId_month.month)) ?? null,
    },
  },
}))

import { DATA_CAP_REACHED, agencyDataSpend, reserveDataSpend, settleDataSpend } from '../data-spend'
import { dataCapFor } from '../usage'

const NOW = new Date('2026-12-09T10:00:00Z')
const MONTH = '2026-12'
const row = (a: string) => rows.get(key(a, MONTH))!
const setSpend = (a: string, usd: number) => rows.set(key(a, MONTH), { agencyId: a, month: MONTH, dataSpendUsd: usd })

beforeEach(() => {
  rows.clear()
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
    expect(await reserveDataSpend('agency_magnet', 0.075, NOW)).toEqual({ ok: true, month: MONTH })
    expect(row('agency_magnet').dataSpendUsd).toBeCloseTo(0.075)
  })
  it('reserves and returns the month it reserved against', async () => {
    expect(await reserveDataSpend('agB', 0.075, NOW)).toEqual({ ok: true, month: MONTH })
    expect(row('agB').dataSpendUsd).toBeCloseTo(0.075)
  })
  it('refuses a reservation that would pass the cap', async () => {
    setSpend('agB', 19.95)
    expect(await reserveDataSpend('agB', 0.075, NOW)).toEqual({ ok: false, error: DATA_CAP_REACHED })
    expect(row('agB').dataSpendUsd).toBe(19.95)
  })
  it('allows a reservation that lands exactly on the cap', async () => {
    setSpend('agB', 19.925)
    expect(await reserveDataSpend('agB', 0.075, NOW)).toMatchObject({ ok: true })
  })
  it('a cap of 0 refuses every paid call', async () => {
    agencies.set('agB', { kind: 'WHITE_LABEL', agentMonthlyDataCapUsd: 0 })
    expect(await reserveDataSpend('agB', 0.075, NOW)).toEqual({ ok: false, error: DATA_CAP_REACHED })
    expect(row('agB').dataSpendUsd).toBe(0)
  })
  it('only one of two concurrent reservations fits the last of the cap', async () => {
    setSpend('agB', 19.9)
    const r = await Promise.all([reserveDataSpend('agB', 0.075, NOW), reserveDataSpend('agB', 0.075, NOW)])
    expect(r.filter((x) => x.ok)).toHaveLength(1)
    expect(row('agB').dataSpendUsd).toBeCloseTo(19.975)
  })
  it('check and reserve are one conditional statement (no read before write)', async () => {
    await reserveDataSpend('agB', 0.075, NOW)
    expect(updateManyCalls).toHaveLength(1)
    expect(updateManyCalls[0].where).toEqual({ agencyId: 'agB', month: MONTH, dataSpendUsd: { lte: 19.925 } })
    expect(updateManyCalls[0].data).toEqual({ dataSpendUsd: { increment: 0.075 } })
  })
  it('keeps floating point out of the cap check', async () => {
    await reserveDataSpend('agB', 0.1, NOW)
    expect(updateManyCalls[0].where.dataSpendUsd).toEqual({ lte: 19.9 })
  })
})

describe('settleDataSpend', () => {
  it('replaces the estimate with the real cost', async () => {
    await reserveDataSpend('agB', 0.075, NOW)
    await settleDataSpend('agB', 0.075, 0.05, MONTH)
    expect(row('agB').dataSpendUsd).toBeCloseTo(0.05)
  })
  it('0 refunds the reservation', async () => {
    await reserveDataSpend('agB', 0.075, NOW)
    await settleDataSpend('agB', 0.075, 0, MONTH)
    expect(row('agB').dataSpendUsd).toBeCloseTo(0)
  })
  it.each([NaN, Infinity, -1])('a bad actual (%p) keeps the reservation', async (bad) => {
    await reserveDataSpend('agB', 0.075, NOW)
    await settleDataSpend('agB', 0.075, bad, MONTH)
    expect(row('agB').dataSpendUsd).toBeCloseTo(0.075)
  })
  it('settles against the reserved month even after the month rolls over', async () => {
    const r = await reserveDataSpend('agB', 0.075, new Date('2026-12-31T23:59:59Z'))
    expect(r).toEqual({ ok: true, month: '2026-12' })
    await settleDataSpend('agB', 0.075, 0.05, '2026-12')
    expect(rows.get(key('agB', '2027-01'))).toBeUndefined()
    expect(row('agB').dataSpendUsd).toBeCloseTo(0.05)
  })
})

describe('agencyDataSpend', () => {
  it('rounds to cents and returns the cap', async () => {
    setSpend('agB', 3.456)
    expect(await agencyDataSpend('agB', NOW)).toEqual({ usd: 3.46, capUsd: 20 })
  })
  it('is zero with no row, and null cap for the house', async () => {
    expect(await agencyDataSpend('agency_magnet', NOW)).toEqual({ usd: 0, capUsd: null })
  })
})
