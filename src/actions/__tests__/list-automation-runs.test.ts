const findMany = jest.fn()
jest.mock('@/lib/agents/auth', () => ({ requireAdminOrManager: jest.fn() }))
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: { skillRun: { findMany: (...a: unknown[]) => findMany(...a) } },
}))

import { listAutomationRuns } from '../automations'

beforeEach(() => jest.clearAllMocks())

const row = (id: string) => ({
  id,
  status: 'SUCCESS',
  error: null,
  output: 'ok',
  queuedAt: new Date(),
  durationMs: 1000,
  clientAccount: { id: 'c1', businessName: 'Big Red', project: { id: 'p1' } },
})

describe('listAutomationRuns', () => {
  it('requests limit + 1 rows scoped to the automation, newest first', async () => {
    findMany.mockResolvedValue([row('r1'), row('r2')])
    await listAutomationRuns('a1', { limit: 20 })
    const arg = findMany.mock.calls[0][0]
    expect(arg.where).toEqual({ automationId: 'a1' })
    expect(arg.take).toBe(21)
    expect(arg.orderBy).toEqual([{ queuedAt: 'desc' }, { id: 'desc' }])
  })

  it('sets hasMore=true and trims to limit when the extra row is present', async () => {
    findMany.mockResolvedValue([row('r1'), row('r2'), row('r3')])
    const r = await listAutomationRuns('a1', { limit: 2 })
    expect(r.hasMore).toBe(true)
    expect(r.runs.map((x) => x.id)).toEqual(['r1', 'r2'])
  })

  it('applies the cursor with skip:1 when provided', async () => {
    findMany.mockResolvedValue([row('r4')])
    await listAutomationRuns('a1', { limit: 20, cursor: 'r3' })
    const arg = findMany.mock.calls[0][0]
    expect(arg.cursor).toEqual({ id: 'r3' })
    expect(arg.skip).toBe(1)
  })
})
