const findManyClients = jest.fn()
const createRun = jest.fn()
const updateSched = jest.fn()
const findManyRuns = jest.fn()
const notifyDiscord = jest.fn()
const executeSkill = jest.fn()

jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    clientAccount: { findMany: (...a: unknown[]) => findManyClients(...a) },
    skillRun: {
      create: (...a: unknown[]) => createRun(...a),
      findMany: (...a: unknown[]) => findManyRuns(...a),
    },
    scheduledSkill: { update: (...a: unknown[]) => updateSched(...a) },
  },
}))
jest.mock('../executor', () => ({ executeSkill: (...a: unknown[]) => executeSkill(...a) }))
jest.mock('@/lib/notifications/discord', () => ({ notifyDiscord: (...a: unknown[]) => notifyDiscord(...a) }))

import { runFanOutSchedule } from '../scheduler'

beforeEach(() => jest.clearAllMocks())

const sched = {
  id: 's1',
  cronExpr: '0 9 * * *',
  skillId: 'sk1',
  postDigest: true,
  digestChannel: 'forum-mentions',
  input: { serpProvider: 'MCP_SCRAPER' },
  skill: { id: 'sk1', name: 'forum_mentions_finder' },
}

it('fans out one run per active client with non-empty aiContext', async () => {
  findManyClients.mockResolvedValue([
    { id: 'c1', businessName: 'A' },
    { id: 'c2', businessName: 'B' },
  ])
  createRun.mockImplementation(({ data }: { data: { clientAccountId: string } }) =>
    Promise.resolve({ id: `run-${data.clientAccountId}` }),
  )
  executeSkill.mockResolvedValue({ success: true, result: '1 new thread' })
  findManyRuns.mockResolvedValue([])

  const out = await runFanOutSchedule(sched as never, new Date('2026-07-31T02:00:00Z'))

  expect(createRun).toHaveBeenCalledTimes(2)
  expect(createRun.mock.calls[0][0].data.clientAccountId).toBe('c1')
  expect(createRun.mock.calls[0][0].data.clientId).toBeUndefined()
  expect(out.ran).toBe(2)
})

it('claims the schedule (advances nextRunAt) before running the batch', async () => {
  findManyClients.mockResolvedValue([{ id: 'c1', businessName: 'A' }])
  createRun.mockResolvedValue({ id: 'r1' })
  executeSkill.mockResolvedValue({ success: true, result: 'ok' })

  await runFanOutSchedule(sched as never, new Date('2026-07-31T02:00:00Z'))

  // First scheduledSkill.update call advances nextRunAt (the claim), before any run.
  expect(updateSched.mock.calls[0][0].data.nextRunAt).toBeInstanceOf(Date)
  const claimOrder = updateSched.mock.invocationCallOrder[0]
  const firstRunOrder = executeSkill.mock.invocationCallOrder[0]
  expect(claimOrder).toBeLessThan(firstRunOrder)
})

it('posts exactly one digest when postDigest is true', async () => {
  findManyClients.mockResolvedValue([{ id: 'c1', businessName: 'A' }])
  createRun.mockResolvedValue({ id: 'r1' })
  executeSkill.mockResolvedValue({ success: true, result: '2 new threads' })

  await runFanOutSchedule(sched as never, new Date())

  expect(notifyDiscord).toHaveBeenCalledTimes(1)
  expect(notifyDiscord.mock.calls[0][0]).toBe('forum-mentions')
})
