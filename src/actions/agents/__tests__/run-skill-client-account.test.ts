const prismaMock = {
  skill: { findUniqueOrThrow: jest.fn() },
  skillRun: { create: jest.fn() },
}
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: prismaMock }))
jest.mock('@/lib/agents/auth', () => ({
  requireAdminOrManager: jest.fn().mockResolvedValue({ userId: 'u', role: 'ADMIN' }),
}))
jest.mock('@/lib/agents/queue', () => ({
  skillRunQueue: { add: jest.fn().mockResolvedValue(undefined) },
}))

import { runSkill } from '@/actions/agents/skills'

describe('runSkill with clientAccountId', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    prismaMock.skill.findUniqueOrThrow.mockResolvedValue({ id: 's1', name: 'gbp' })
    prismaMock.skillRun.create.mockResolvedValue({ id: 'run1' })
  })

  it('creates a run scoped to a ClientAccount (clientId null)', async () => {
    const res = await runSkill({ skillId: 's1', clientAccountId: 'ca1', input: {} })
    expect(res).toEqual({ skillRunId: 'run1' })
    const data = prismaMock.skillRun.create.mock.calls[0][0].data
    expect(data.clientAccountId).toBe('ca1')
    expect(data.clientId).toBeNull()
  })

  it('still supports clientId-scoped runs', async () => {
    await runSkill({ skillId: 's1', clientId: 'c1', input: {} })
    const data = prismaMock.skillRun.create.mock.calls[0][0].data
    expect(data.clientId).toBe('c1')
    expect(data.clientAccountId).toBeNull()
  })

  it('rejects when neither clientId nor clientAccountId is given', async () => {
    await expect(runSkill({ skillId: 's1', input: {} })).rejects.toThrow(
      /requires clientId or clientAccountId/,
    )
  })
})
