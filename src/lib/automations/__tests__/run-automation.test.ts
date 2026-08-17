const findEnrollments = jest.fn()
const createRun = jest.fn()
const updateAutomation = jest.fn()
const notifyDiscord = jest.fn()
const executeSkill = jest.fn()

jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    automationClient: { findMany: (...a: unknown[]) => findEnrollments(...a) },
    skillRun: { create: (...a: unknown[]) => createRun(...a) },
    automation: { update: (...a: unknown[]) => updateAutomation(...a) },
  },
}))
jest.mock('@/lib/agents/skills/executor', () => ({ executeSkill: (...a: unknown[]) => executeSkill(...a) }))
jest.mock('@/lib/notifications/discord', () => ({ notifyDiscord: (...a: unknown[]) => notifyDiscord(...a) }))

import { runAutomation } from '../scheduler'

beforeEach(() => jest.clearAllMocks())

const automation = {
  id: 'a1',
  cronExpr: '0 18 * * *',
  skillId: 'sk1',
  digestChannel: 'forum-mentions',
  input: { serpProvider: 'MCP_SCRAPER' },
  skill: { id: 'sk1', name: 'forum_mentions_finder' },
}

it('fans out one run per ENROLLED + eligible client only', async () => {
  findEnrollments.mockResolvedValue([
    { clientAccount: { id: 'c1', businessName: 'A' } },
    { clientAccount: { id: 'c2', businessName: 'B' } },
  ])
  createRun.mockImplementation(({ data }: { data: { clientAccountId: string } }) =>
    Promise.resolve({ id: `run-${data.clientAccountId}` }),
  )
  executeSkill.mockResolvedValue({ success: true, result: '1 new thread' })

  const out = await runAutomation(automation as never, new Date('2026-08-01T02:00:00Z'))

  expect(findEnrollments).toHaveBeenCalledTimes(1)
  expect(createRun).toHaveBeenCalledTimes(2)
  expect(createRun.mock.calls[0][0].data.clientAccountId).toBe('c1')
  expect(createRun.mock.calls[0][0].data.automationId).toBe('a1')
  expect(out.ran).toBe(2)
})

it('claims the automation (advances nextRunAt) before running the batch', async () => {
  findEnrollments.mockResolvedValue([{ clientAccount: { id: 'c1', businessName: 'A' } }])
  createRun.mockResolvedValue({ id: 'r1' })
  executeSkill.mockResolvedValue({ success: true, result: 'ok' })

  await runAutomation(automation as never, new Date('2026-08-01T02:00:00Z'))

  expect(updateAutomation.mock.calls[0][0].data.nextRunAt).toBeInstanceOf(Date)
  expect(updateAutomation.mock.invocationCallOrder[0]).toBeLessThan(
    executeSkill.mock.invocationCallOrder[0],
  )
})

it('posts exactly one digest to the configured channel', async () => {
  findEnrollments.mockResolvedValue([{ clientAccount: { id: 'c1', businessName: 'A' } }])
  createRun.mockResolvedValue({ id: 'r1' })
  executeSkill.mockResolvedValue({ success: true, result: '2 new threads' })

  await runAutomation(automation as never, new Date())

  expect(notifyDiscord).toHaveBeenCalledTimes(1)
  expect(notifyDiscord.mock.calls[0][0]).toBe('forum-mentions')
})
