const prismaMock = {
  skillRun: { findUniqueOrThrow: jest.fn(), create: jest.fn() },
}
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: prismaMock }))
jest.mock('@/lib/agents/auth', () => ({
  requireAdminOrManager: jest.fn().mockResolvedValue({ userId: 'u', role: 'ADMIN' }),
}))
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }))
jest.mock('@/lib/agents/queue', () => ({
  skillRunQueue: { add: jest.fn().mockResolvedValue(undefined) },
}))

import { retrySkillRun } from '@/actions/agents/queue'

const DAY = 86_400_000
const run = (over: Record<string, unknown>) => ({
  id: 'r1', clientId: 'c', agentId: null, conversationId: null, skillId: 's', skillName: 'n',
  status: 'FAILED', origin: 'AGENTS_TAB', input: { x: 1 }, queuedAt: new Date(), ...over,
})

describe('retrySkillRun', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    prismaMock.skillRun.create.mockResolvedValue({ id: 'new' })
  })

  it('refuses a run whose input was reset by retention', async () => {
    prismaMock.skillRun.findUniqueOrThrow.mockResolvedValue(run({ input: {}, queuedAt: new Date(Date.now() - 200 * DAY) }))
    const res = await retrySkillRun('r1')
    expect(res).toEqual({ error: expect.stringMatching(/cleared by data retention/) })
    expect(prismaMock.skillRun.create).not.toHaveBeenCalled()
  })

  it('still retries a recent run, even with an empty input', async () => {
    prismaMock.skillRun.findUniqueOrThrow.mockResolvedValue(run({ input: {} }))
    expect(await retrySkillRun('r1')).toEqual({ success: true, skillRunId: 'new' })
  })

  it('retries an old run that kept its input', async () => {
    prismaMock.skillRun.findUniqueOrThrow.mockResolvedValue(run({ queuedAt: new Date(Date.now() - 200 * DAY) }))
    expect(await retrySkillRun('r1')).toEqual({ success: true, skillRunId: 'new' })
  })
})
