// An in-memory AgentUsage table for the counting tests: one row per agency and month. `updateMany`
// is one synchronous check-and-write, like a single conditional SQL UPDATE.
const ZERO = { runs: 0, runSeconds: 0, images: 0, teamImages: 0, dataSpendUsd: 0, teamDataSpendUsd: 0 }
type Column = keyof typeof ZERO
export type UsageRow = { agencyId: string; month: string } & typeof ZERO
type Change = { increment?: number; decrement?: number }
type Bound = { lt?: number; lte?: number; gt?: number }
type Key = { agencyId: string; month: string }
type Where = Key & Partial<Record<Column, Bound>>

const COLUMNS = Object.keys(ZERO) as Column[]

export class FakeUsageTable {
  rows = new Map<string, UsageRow>()
  updateManyCalls: { where: Where; data: Partial<Record<Column, Change>> }[] = []

  row(agencyId: string, month: string): UsageRow | undefined {
    return this.rows.get(`${agencyId}|${month}`)
  }

  set(agencyId: string, month: string, values: Partial<typeof ZERO>): void {
    this.rows.set(`${agencyId}|${month}`, { agencyId, month, ...ZERO, ...values })
  }

  private change(row: UsageRow, data: Partial<Record<Column, Change>>): UsageRow {
    for (const c of COLUMNS) row[c] += (data[c]?.increment ?? 0) - (data[c]?.decrement ?? 0)
    return row
  }

  upsert = async (a: { where: { agencyId_month: Key }; create: Key & Partial<typeof ZERO>; update: Partial<Record<Column, Change>> }) => {
    const { agencyId, month } = a.where.agencyId_month
    const row = this.row(agencyId, month)
    if (row) return this.change(row, a.update)
    this.set(agencyId, month, a.create)
    return this.row(agencyId, month)
  }

  update = async (a: { where: { agencyId_month: Key }; data: Partial<Record<Column, Change>> }) => {
    const row = this.row(a.where.agencyId_month.agencyId, a.where.agencyId_month.month)
    if (!row) throw new Error('Record to update not found')
    return this.change(row, a.data)
  }

  updateMany = async (a: { where: Where; data: Partial<Record<Column, Change>> }) => {
    this.updateManyCalls.push(a)
    const row = this.row(a.where.agencyId, a.where.month)
    const fits = (c: Column) => {
      const b = a.where[c] ?? {}
      return row![c] < (b.lt ?? Infinity) && row![c] <= (b.lte ?? Infinity) && row![c] > (b.gt ?? -Infinity)
    }
    if (!row || !COLUMNS.every(fits)) return { count: 0 }
    this.change(row, a.data)
    return { count: 1 }
  }

  findUnique = async (a: { where: { agencyId_month: Key }; select?: Partial<Record<Column, boolean>> }) => {
    const row = this.row(a.where.agencyId_month.agencyId, a.where.agencyId_month.month)
    if (!row || !a.select) return row ?? null
    return Object.fromEntries(COLUMNS.filter((c) => a.select![c]).map((c) => [c, row[c]]))
  }
}
