// Usage reports against a real platform_* database, with two throwaway agencies (TEST_AIU_ prefix).
// Runs only when TENANT_TEST_DATABASE_URL is set; skipped otherwise.
import { assertPlatformDatabase } from '@/lib/platform/db-guard'

const URL_ = process.env.TENANT_TEST_DATABASE_URL
const run = URL_ ? describe : describe.skip
const PREFIX = 'TEST_AIU_'
jest.setTimeout(60000) // remote database over a tunnel

run('usage report isolation and months', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loaded after the env is set
  let prisma: any, report: typeof import('../report')
  let A: string, B: string, clientA: string, clientB: string

  async function cleanup() {
    await prisma.aiUsageEvent.deleteMany({ where: { source: { startsWith: PREFIX } } })
    await prisma.clientAccount.deleteMany({ where: { businessName: { startsWith: PREFIX } } })
    await prisma.agency.deleteMany({ where: { name: { startsWith: PREFIX } } })
  }

  const ev = (agencyId: string, clientAccountId: string | null, createdAt: string, input: number, cost = 1) =>
    prisma.aiUsageEvent.create({
      data: {
        agencyId, clientAccountId, agentKey: 'seo', source: `${PREFIX}chat`, inputTokens: input, outputTokens: 0,
        cacheReadTokens: 7, cacheWriteTokens: 0, costUsd: cost, createdAt: new Date(createdAt),
      },
    })

  beforeAll(async () => {
    assertPlatformDatabase(URL_)
    process.env.DATABASE_URL = URL_
    prisma = (await import('@/lib/prisma')).default
    report = await import('../report')
    await cleanup()
    A = (await prisma.agency.create({ data: { name: `${PREFIX}A`, brandName: `${PREFIX}A` } })).id
    B = (await prisma.agency.create({ data: { name: `${PREFIX}B`, brandName: `${PREFIX}B` } })).id
    clientA = (await prisma.clientAccount.create({ data: { businessName: `${PREFIX}client A`, agencyId: A } })).id
    clientB = (await prisma.clientAccount.create({ data: { businessName: `${PREFIX}client B`, agencyId: B } })).id
    await ev(A, clientA, '2026-11-15T12:00:00Z', 100)
    await ev(A, null, '2026-11-20T12:00:00Z', 10)
    await ev(B, clientB, '2026-11-15T12:00:00Z', 5000)
    // month boundaries, UTC: the last millisecond of November and the first of December
    await ev(A, clientA, '2026-11-30T23:59:59.999Z', 1)
    await ev(A, clientA, '2026-12-01T00:00:00.000Z', 1000)
  })

  afterAll(async () => {
    if (!prisma) return
    await cleanup()
    await prisma.$disconnect()
  })

  it("agency A's report never contains agency B's rows or client names", async () => {
    const r = await report.agencyUsageReport(A, '2026-11')
    expect(r.totals).toMatchObject({ calls: 3, tokens: 111, cacheReads: 21 })
    expect(r.byClient.map((c) => c.name).sort()).toEqual([`${PREFIX}client A`, 'Agency-wide'].sort())
    expect(JSON.stringify(r)).not.toContain('client B')
    const b = await report.agencyUsageReport(B, '2026-11')
    expect(b.totals.tokens).toBe(5000)
    expect(b.byClient.map((c) => c.name)).toEqual([`${PREFIX}client B`])
  })

  it('counts months in UTC', async () => {
    expect((await report.agencyUsageReport(A, '2026-11')).totals.calls).toBe(3)
    const dec = await report.agencyUsageReport(A, '2026-12')
    expect(dec.totals).toMatchObject({ calls: 1, tokens: 1000 })
  })

  it('the team report can narrow to one agency', async () => {
    const r = await report.platformUsageReport('2026-11', A)
    expect(r.byAgency.map((x) => x.name)).toEqual([`${PREFIX}A`])
    expect(r.heaviest.every((h) => h.agencyName === `${PREFIX}A`)).toBe(true)
  })
})
