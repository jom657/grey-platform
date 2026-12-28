jest.mock('@/lib/prisma', () => ({ __esModule: true, default: {} }))
jest.mock('@/lib/agents/skills/run-broadcaster', () => ({ broadcastRunEvent: jest.fn() }))

import { loadChatView } from '../chat-read'
import type { PortalContext } from '@/lib/auth'

const team: PortalContext = { viewer: 'team', userId: 't1', agencyId: 'a1', teamRole: 'ADMIN', canWrite: true }
const agency: PortalContext = { viewer: 'agency', userId: 'u1', agencyId: 'a1', agencyRole: 'STAFF', canWrite: true }

const T0 = new Date('2026-12-10T10:00:00Z')
const T1 = new Date('2026-12-10T10:01:32Z')

function row(over: Record<string, unknown>) {
  return {
    id: 'm1',
    role: 'ASSISTANT',
    content: 'hi',
    status: 'DONE',
    error: null,
    toolEvents: [],
    createdAt: T0,
    startedAt: T0,
    finishedAt: T1,
    inputTokens: null,
    outputTokens: null,
    cacheReadTokens: null,
    cacheWriteTokens: null,
    costUsd: null,
    numTurns: null,
    ...over,
  }
}

function fakeDb(rows: unknown[]) {
  const empty = { findMany: async () => [] }
  return {
    agentChat: { findFirst: async () => ({ id: 'c1', title: 't', agentKey: 'seo', access: 'AGENCY', clientAccountId: null, updatedAt: T0 }) },
    agentChatMessage: { findMany: async () => [...rows] },
    agentFile: empty,
    agentDeliverable: empty,
    agentProposal: { ...empty, updateMany: async () => ({ count: 0 }) },
    clientAccount: { findFirst: async () => null },
  } as never
}

const usageRow = row({
  inputTokens: 1000,
  outputTokens: 2000,
  cacheReadTokens: 50_000,
  cacheWriteTokens: 300,
  costUsd: 0.41,
  numTurns: 9,
})

describe('loadChatView usage', () => {
  it('sums new tokens, keeps cache reads apart and takes seconds from the timestamps', async () => {
    const v = await loadChatView(fakeDb([usageRow]), 'c1', team)
    expect(v?.messages[0].usage).toEqual({
      tokens: 3300,
      cacheReads: 50_000,
      inputTokens: 1000,
      outputTokens: 2000,
      cacheWrites: 300,
      steps: 9,
      seconds: 92,
      costUsd: 0.41,
    })
  })

  it('has no costUsd key at all when the viewer is not the team', async () => {
    const v = await loadChatView(fakeDb([usageRow]), 'c1', agency)
    const usage = v?.messages[0].usage
    expect(usage).not.toBeNull()
    expect('costUsd' in (usage as object)).toBe(false)
    expect(JSON.stringify(v)).not.toContain('0.41')
  })

  it('is null for a reply without usage', async () => {
    const v = await loadChatView(fakeDb([row({})]), 'c1', team)
    expect(v?.messages[0].usage).toBeNull()
  })
})
