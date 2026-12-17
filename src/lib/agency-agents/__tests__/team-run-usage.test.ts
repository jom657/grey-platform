// One whole chat run against an in-memory AgentUsage table, with the real counting code: what a run
// of our team's and one of the agency's leave behind in the agency's month.
import { FakeUsageTable } from './fake-usage-table'

const mockTable = new FakeUsageTable()
const mockMessage = jest.fn()
const mockUpdateMany = jest.fn()
const mockAgency = jest.fn()
jest.mock('@/lib/prisma', () => {
  const none = { findMany: async () => [], updateMany: async () => ({ count: 0 }), update: async () => ({}) }
  const client = {
    agentChatMessage: { ...none, findUnique: () => mockMessage(), findMany: async () => [{ role: 'USER', content: 'Go' }], updateMany: (a: unknown) => mockUpdateMany(a) },
    agentChat: none,
    agentFile: none,
    agentDeliverable: none,
    agentProposal: none,
    agency: { findUnique: async () => mockAgency() },
    systemSettings: { upsert: async () => ({ agentDefaultMonthlyRunCap: 200, agentDefaultMonthlyImageCap: 100, agentDefaultMonthlyDataCapUsd: 20 }) },
    get agentUsage() {
      return mockTable
    },
    $transaction: (fn: (tx: unknown) => unknown) => fn(client),
  }
  return { __esModule: true, default: client }
})
jest.mock('@/lib/ai-usage/usage', () => ({ ...jest.requireActual('@/lib/ai-usage/usage'), recordAiUsage: jest.fn() }))
jest.mock('@/lib/agents/skills/run-broadcaster', () => ({ broadcastRunEvent: jest.fn() }))
jest.mock('@/lib/agency-agents/run-token', () => ({ signAgentRunToken: () => 'run-token' }))

import { runChatMessage } from '../chat-run'
import { reserveDataSpend } from '../data-spend'
import type { runAgencyAgent } from '../sidecar-run'
import { reserveAgentImage, usageMonth } from '../usage'

type RunFn = typeof runAgencyAgent
const MONTH = usageMonth()
const CAPS = { agentMonthlyRunCap: 5, agentMonthlyImageCap: 3, agentMonthlyDataCapUsd: 1 }
const USED_UP = { runs: 5, runSeconds: 60, images: 3, dataSpendUsd: 1 }

/** Runs a 30-second chat whose tools make one image and pay 0.5 dollars for keyword data. */
async function chat(access: 'AGENCY' | 'TEAM', kind: 'WHITE_LABEL' | 'HOUSE' = 'WHITE_LABEL') {
  mockAgency.mockReturnValue({ kind, ...CAPS })
  mockMessage.mockResolvedValue({
    id: 'm1', role: 'ASSISTANT', status: 'QUEUED', createdAt: new Date(),
    chat: { id: 'c1', clientAccountId: null, agentKey: 'assistant', access, sidecarSessionId: null, agency: { id: 'a1', kind, features: ['tool:agents'] }, clientAccount: null },
  })
  const tools = { ran: false, image: false, data: false }
  const run = async (o: Parameters<RunFn>[0]) => {
    tools.ran = true
    tools.image = await reserveAgentImage(o.agencyId, o.access)
    tools.data = (await reserveDataSpend(o.agencyId, o.access, 0.5)).ok
    return { result: 'Done.', sessionId: null, files: [], skipped: [], largeFiles: [] }
  }
  let t = Date.now() - 30_000
  await runChatMessage('m1', { run: run as unknown as RunFn, now: () => new Date((t += 30_000)) })
  return tools
}
const row = () => mockTable.row('a1', MONTH)

beforeEach(() => {
  mockTable.rows.clear()
  mockUpdateMany.mockReset().mockResolvedValue({ count: 1 })
})

it('a TEAM run adds nothing to runs, runSeconds, images or dataSpendUsd', async () => {
  mockTable.set('a1', MONTH, { runs: 2, runSeconds: 60, images: 1, dataSpendUsd: 0.25 })
  expect(await chat('TEAM')).toEqual({ ran: true, image: true, data: true })
  expect(row()).toMatchObject({ runs: 2, runSeconds: 60, images: 1, dataSpendUsd: 0.25 })
})

it('TEAM images and data spend go to teamImages and teamDataSpendUsd, with no cap', async () => {
  mockTable.set('a1', MONTH, { ...USED_UP, teamImages: 400, teamDataSpendUsd: 90 })
  expect(await chat('TEAM')).toEqual({ ran: true, image: true, data: true })
  expect(row()).toMatchObject({ ...USED_UP, teamImages: 401, teamDataSpendUsd: 90.5 })
})

it('AGENCY limits behave as before, house included', async () => {
  expect(await chat('AGENCY')).toEqual({ ran: true, image: true, data: true })
  expect(row()).toMatchObject({ runs: 1, runSeconds: 30, images: 1, dataSpendUsd: 0.5, teamImages: 0, teamDataSpendUsd: 0 })

  mockTable.set('a1', MONTH, { ...USED_UP, runs: 4 })
  expect(await chat('AGENCY')).toEqual({ ran: true, image: false, data: false })
  expect(row()).toMatchObject({ ...USED_UP, runSeconds: 90 })
  // That was the last run of the month.
  expect(await chat('AGENCY')).toMatchObject({ ran: false })
  expect(row()).toMatchObject({ runs: 5 })

  // The house agency has no cap and is still counted.
  expect(await chat('AGENCY', 'HOUSE')).toEqual({ ran: true, image: true, data: true })
  expect(row()).toMatchObject({ runs: 6, runSeconds: 120, images: 4, dataSpendUsd: 1.5, teamImages: 0, teamDataSpendUsd: 0 })
})
