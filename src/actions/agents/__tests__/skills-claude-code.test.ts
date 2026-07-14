jest.mock('@/lib/agents/auth', () => ({
  requireAdminOrManager: jest.fn().mockResolvedValue({ userId: 'u', role: 'ADMIN' }),
}))
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: { skill: { findUnique: jest.fn(), create: jest.fn() } },
}))

import { createSkill } from '@/actions/agents/skills'

describe('createSkill CLAUDE_CODE validation', () => {
  it('rejects CLAUDE_CODE without claudeCodeSkillName', async () => {
    const res = await createSkill({
      name: 'gbp_test',
      displayName: 'GBP Test',
      description: 'desc',
      skillType: 'CLAUDE_CODE',
      inputSchema: [],
    } as never)
    expect('error' in res).toBe(true)
  })

})
