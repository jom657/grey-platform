/**
 * @jest-environment node
 */
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: {} }))

type Row = { id: string; agencyId: string }
const CLIENTS: Row[] = [
  { id: 'cM1', agencyId: 'agency_magnet' },
  { id: 'cM2', agencyId: 'agency_magnet' },
  { id: 'cB1', agencyId: 'agB' },
]
const writes: { model: string; agencyId: string; data: Record<string, unknown> }[] = []
const clientUpdate = jest.fn()
jest.mock('@/lib/tenant/db', () => ({
  tenantDb: (agencyId: string) => ({
    clientAccount: {
      findFirst: (args: { where: Record<string, unknown> }) =>
        Promise.resolve(CLIENTS.find((r) => r.agencyId === agencyId && r.id === args.where.id) ?? null),
      update: (...a: unknown[]) => clientUpdate(...a),
    },
    agentDeliverable: {
      create: (args: { data: Record<string, unknown> }) => {
        writes.push({ model: 'agentDeliverable', agencyId, data: args.data })
        return Promise.resolve({ id: 'del1' })
      },
    },
    agentProposal: {
      create: (args: { data: Record<string, unknown> }) => {
        writes.push({ model: 'agentProposal', agencyId, data: args.data })
        return Promise.resolve({ id: 'prop1' })
      },
    },
  }),
}))
const hasTasks = jest.fn()
jest.mock('@/lib/agency-tasks/feature', () => ({ agencyHasTasks: (...a: unknown[]) => hasTasks(...a) }))

import { registerAgentProposeTools } from '../mcp/propose-tools'
import { CLIENT_SCOPE_REFUSAL, type RunContext } from '../run-context'

type Result = { content: { text: string }[]; isError?: boolean }
type Handler = (args: Record<string, unknown>) => Promise<Result>
function setup(agencyId: string, clientAccountId: string | null, access: RunContext['token']['access'] = 'AGENCY') {
  const handlers: Record<string, Handler> = {}
  const ctx: RunContext = {
    token: { agencyId, clientAccountId, chatId: 'chat_tok', agentKey: 'assistant', access, exp: Date.now() + 60000 },
    agency: { id: agencyId, kind: agencyId === 'agency_magnet' ? 'HOUSE' : 'WHITE_LABEL', name: 'N' },
  }
  registerAgentProposeTools({ tool: (n: string, _d: string, _s: unknown, h: Handler) => { handlers[n] = h } } as never, ctx)
  return handlers
}
const body = (r: Result) => JSON.parse(r.content[0].text)

beforeEach(() => {
  writes.length = 0
  clientUpdate.mockReset()
  hasTasks.mockReset().mockResolvedValue(true)
})

const goodDel = { clientAccountId: 'cM1', kind: 'blog_post', title: 'T', body: 'B', files: ['a.png'] }
const goodBrain = { clientAccountId: 'cM1', section: 'voiceTone', mode: 'append', text: 'x', reason: 'y' }
const goodTask = { clientAccountId: 'cM1', title: 'Do it' }

describe('scope', () => {
  const calls: [string, Record<string, unknown>][] = [
    ['propose_deliverable', { ...goodDel, clientAccountId: 'cB1' }],
    ['propose_brain_update', { ...goodBrain, clientAccountId: 'cB1' }],
    ['propose_task', { ...goodTask, clientAccountId: 'cB1' }],
  ]
  it.each(calls)('%s refuses a foreign client and writes nothing', async (name, args) => {
    const h = setup('agency_magnet', null)
    const r = await h[name](args)
    expect(r.isError).toBe(true)
    expect(r.content[0].text).toContain(CLIENT_SCOPE_REFUSAL)
    expect(writes).toHaveLength(0)
  })
  it.each(calls)('%s refuses a sibling client for a client-level token', async (name, args) => {
    const h = setup('agency_magnet', 'cM1')
    const r = await h[name]({ ...args, clientAccountId: 'cM2' })
    expect(r.isError).toBe(true)
    expect(r.content[0].text).toContain(CLIENT_SCOPE_REFUSAL)
    expect(writes).toHaveLength(0)
  })
})

it.each(['AGENCY', 'TEAM'] as const)('work gets the access of its run token: %s', async (access) => {
  const h = setup('agB', null, access)
  const evil = { clientAccountId: 'cB1', access: access === 'TEAM' ? 'AGENCY' : 'TEAM' }
  await h.propose_deliverable({ ...goodDel, ...evil })
  await h.propose_brain_update({ ...goodBrain, ...evil })
  await h.propose_task({ ...goodTask, ...evil })
  expect(writes.map((w) => [w.model, w.data.access])).toEqual([
    ['agentDeliverable', access],
    ['agentProposal', access],
    ['agentProposal', access],
  ])
})

describe('propose_deliverable', () => {
  it('stores with enum kind and token chat/agent', async () => {
    const r = await setup('agency_magnet', null).propose_deliverable({ ...goodDel, chatId: 'evil', agentKey: 'evil' })
    expect(body(r)).toEqual({ deliverableId: 'del1' })
    expect(writes[0].data).toMatchObject({ clientAccountId: 'cM1', chatId: 'chat_tok', agentKey: 'assistant', kind: 'BLOG_POST', title: 'T', body: 'B', files: ['a.png'] })
  })
  it('rejects a 150,001-char body', async () => {
    const r = await setup('agency_magnet', null).propose_deliverable({ ...goodDel, body: 'x'.repeat(150001) })
    expect(r.isError).toBe(true)
    expect(writes).toHaveLength(0)
  })
  it('accepts a 150,000-char body', async () => {
    const r = await setup('agency_magnet', null).propose_deliverable({ ...goodDel, body: 'x'.repeat(150000) })
    expect(r.isError).toBeUndefined()
  })
  it.each(['../../etc/passwd', 'a..b', 'a/b', '.hidden', 'x'.repeat(122)])('rejects file name %s', async (f) => {
    const r = await setup('agency_magnet', null).propose_deliverable({ ...goodDel, files: [f] })
    expect(r.isError).toBe(true)
    expect(writes).toHaveLength(0)
  })
  it('rejects 21 files, unknown kind, long title, empty title', async () => {
    const h = setup('agency_magnet', null)
    for (const bad of [
      { files: Array.from({ length: 21 }, (_, i) => `f${i}.png`) },
      { kind: 'video' },
      { title: 'x'.repeat(201) },
      { title: '' },
      { title: '   ' },
      { body: '' },
    ]) {
      const r = await h.propose_deliverable({ ...goodDel, ...bad })
      expect(r.isError).toBe(true)
    }
    expect(writes).toHaveLength(0)
  })
})

describe('propose_brain_update', () => {
  it.each(['credentials', 'legacy', 'nope'])('rejects section %s', async (section) => {
    const r = await setup('agency_magnet', null).propose_brain_update({ ...goodBrain, section })
    expect(r.isError).toBe(true)
    expect(writes).toHaveLength(0)
  })
  it('stores the proposal and leaves ClientAccount.brain untouched', async () => {
    const r = await setup('agency_magnet', null).propose_brain_update({ ...goodBrain, chatId: 'evil' })
    expect(body(r)).toEqual({ proposalId: 'prop1' })
    expect(clientUpdate).not.toHaveBeenCalled()
    expect(writes[0].data).toEqual({
      clientAccountId: 'cM1', chatId: 'chat_tok', agentKey: 'assistant', access: 'AGENCY', kind: 'BRAIN_UPDATE',
      payload: { section: 'voiceTone', mode: 'append', text: 'x', reason: 'y' },
    })
  })
  it('accepts a list key', async () => {
    const r = await setup('agency_magnet', null).propose_brain_update({ ...goodBrain, section: 'targetKeywords' })
    expect(r.isError).toBeUndefined()
  })
  it('rejects bad mode, long text and reason', async () => {
    const h = setup('agency_magnet', null)
    for (const bad of [{ mode: 'delete' }, { text: 'x'.repeat(8001) }, { reason: 'x'.repeat(501) }, { text: '' }, { reason: '' }]) {
      expect((await h.propose_brain_update({ ...goodBrain, ...bad })).isError).toBe(true)
    }
    expect(writes).toHaveLength(0)
  })
})

describe('propose_task', () => {
  it('refuses without tool:tasks', async () => {
    hasTasks.mockResolvedValue(false)
    const r = await setup('agency_magnet', null).propose_task(goodTask)
    expect(r.content[0].text).toBe('Error: Tasks are off for this agency.')
    expect(writes).toHaveLength(0)
  })
  it('stores a TASK proposal with token ids', async () => {
    const r = await setup('agency_magnet', null).propose_task({ ...goodTask, description: 'd', dueDate: '2026-12-31', chatId: 'evil' })
    expect(body(r)).toEqual({ proposalId: 'prop1' })
    expect(writes[0].data).toEqual({
      clientAccountId: 'cM1', chatId: 'chat_tok', agentKey: 'assistant', access: 'AGENCY', kind: 'TASK',
      payload: { title: 'Do it', description: 'd', dueDate: '2026-12-31' },
    })
  })
  it('rejects bad dates and caps', async () => {
    const h = setup('agency_magnet', null)
    for (const bad of [{ dueDate: '2026-02-30' }, { dueDate: '12/31/2026' }, { title: '' }, { title: '   ' }, { title: 'x'.repeat(201) }, { description: 'x'.repeat(4001) }]) {
      expect((await h.propose_task({ ...goodTask, ...bad })).isError).toBe(true)
    }
    expect(writes).toHaveLength(0)
  })
})
