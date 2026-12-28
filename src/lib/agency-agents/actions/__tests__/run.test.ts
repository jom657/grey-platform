// The approval engine (W3 Task 6): approve, edit, dismiss and cancel ACTION proposals. A fake executor
// map, an in-memory tenantDb whose updateMany honours its `where`, and the real parseActionPayload
// (wrapped only so calls can be checked).
import { z } from 'zod'
import type { ActionExecutor } from '../executors/types'

type Row = Record<string, unknown>

// Agency agA owns clients c1 (ACTIVE) and c2 (ARCHIVED); agency agB owns c3.
const CLIENT_AGENCY: Record<string, string> = { c1: 'agA', c2: 'agA', c3: 'agB' }
const store: { proposals: Row[]; clients: Row[] } = { proposals: [], clients: [] }

function fieldMatches(value: unknown, cond: unknown): boolean {
  if (cond && typeof cond === 'object' && !(cond instanceof Date)) {
    const c = cond as Row
    if ('in' in c) return (c.in as unknown[]).includes(value)
    if ('lt' in c) return value instanceof Date && value.getTime() < (c.lt as Date).getTime()
  }
  if (cond instanceof Date) return value instanceof Date && value.getTime() === cond.getTime()
  return value === cond
}
const matches = (r: Row, where: Row) => Object.entries(where).every(([k, v]) => fieldMatches(r[k], v))

function apply(r: Row, data: Row) {
  for (const [k, v] of Object.entries(data)) {
    if (v && typeof v === 'object' && 'increment' in (v as Row)) r[k] = (r[k] as number) + ((v as Row).increment as number)
    else r[k] = v
  }
}

function fakeDb(agencyId: string) {
  const ownsProposal = (r: Row) => CLIENT_AGENCY[r.clientAccountId as string] === agencyId
  return {
    agentProposal: {
      findFirst: jest.fn(async (a: { where: Row }) => {
        const r = store.proposals.find((p) => ownsProposal(p) && matches(p, a.where))
        return r ? { ...r } : null
      }),
      updateMany: jest.fn(async (a: { where: Row; data: Row }) => {
        const hits = store.proposals.filter((p) => ownsProposal(p) && matches(p, a.where))
        hits.forEach((p) => apply(p, a.data))
        return { count: hits.length }
      }),
    },
    clientAccount: {
      findFirst: jest.fn(async (a: { where: Row }) => {
        const r = store.clients.find((c) => CLIENT_AGENCY[c.id as string] === agencyId && matches(c, a.where))
        return r ? { ...r } : null
      }),
    },
  }
}
const tenantDb = jest.fn((agencyId: string) => fakeDb(agencyId))
jest.mock('@/lib/tenant/db', () => ({ tenantDb: (id: string) => tenantDb(id) }))

const ALL_ON = { kind: 'WHITE_LABEL', features: ['tool:agents', 'tool:gbp'] }
const loadAgency = jest.fn()
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: { agency: { findUnique: (...a: unknown[]) => loadAgency(...a) } } }))

jest.mock('../kinds', () => {
  const actual = jest.requireActual('../kinds')
  return { ...actual, parseActionPayload: jest.fn(actual.parseActionPayload) }
})

import { parseActionPayload } from '../kinds'
import {
  ALREADY_APPROVED,
  ALREADY_CREATED,
  ALREADY_DISMISSED,
  ALREADY_OUT,
  APPROVE_CHANGED,
  CHANGED,
  CLIENT_INACTIVE,
  GENERIC_FAIL,
  NEEDS_EDIT,
  NOT_AVAILABLE,
  NOT_CANCELLABLE,
  NOT_FOUND,
  PUBLISHED_PARTS,
  STALE_ACTION_ERROR,
  approveAction,
  cancelActionSchedule,
  dismissAction,
  editAction,
  failStaleActions,
} from '../run'
import type { TenantDb } from '@/lib/tenant/db'

const NOW = new Date('2026-12-10T12:00:00Z')
const MIN = 60_000
const now = () => NOW
const at = (ms: number) => new Date(NOW.getTime() + ms)

type Calls = { order: string[] }
const calls: Calls = { order: [] }

function makeExecutor(over: Partial<ActionExecutor> = {}): ActionExecutor & { [k: string]: unknown } {
  return {
    preflight: jest.fn(async () => {
      calls.order.push('preflight')
      return null
    }),
    execute: jest.fn(async () => {
      calls.order.push('execute')
      return { ok: true as const, url: 'https://example.test/done', note: 'Done.' }
    }),
    ...over,
  } as ActionExecutor & { [k: string]: unknown }
}

let exec: ReturnType<typeof makeExecutor>
const executors = () => ({ wp_draft: exec, gbp_post: exec })
const deps = () => ({ executors: executors(), now })

function action(over: Row = {}): Row {
  return {
    id: 'a1',
    clientAccountId: 'c1',
    chatId: 'chat1',
    messageId: 'm1',
    agentKey: 'content',
    access: 'AGENCY',
    kind: 'ACTION',
    actionKind: 'wp_draft',
    payload: { type: 'post', title: 'Roof repair costs', markdown: '# Costs\n\nText.' },
    status: 'PENDING',
    version: 0,
    targetId: null,
    attempts: 0,
    error: null,
    errorDetail: null,
    approval: null,
    resultUrl: null,
    resultNote: null,
    startedAt: null,
    finishedAt: null,
    wentLiveAt: null,
    decidedById: null,
    decidedAt: null,
    ...over,
  }
}
const row = (id = 'a1') => store.proposals.find((p) => p.id === id)!

beforeEach(() => {
  jest.clearAllMocks()
  calls.order = []
  exec = makeExecutor()
  store.proposals = [action()]
  store.clients = [
    { id: 'c1', status: 'ACTIVE' },
    { id: 'c2', status: 'ARCHIVED' },
    { id: 'c3', status: 'ACTIVE' },
  ]
  loadAgency.mockImplementation(async () => {
    calls.order.push('feature')
    return ALL_ON
  })
})

describe('approveAction', () => {
  it('runs the executor and stores DONE with the result', async () => {
    expect(await approveAction('agA', 'a1', 'u1', 0, undefined, deps())).toEqual({
      ok: true,
      status: 'DONE',
      url: 'https://example.test/done',
      note: 'Done.',
    })
    expect(row()).toMatchObject({
      status: 'DONE',
      decidedById: 'u1',
      attempts: 1,
      resultUrl: 'https://example.test/done',
      resultNote: 'Done.',
      error: null,
    })
    expect(row().finishedAt).toEqual(NOW)
    expect(loadAgency).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'agA' } }))
    expect(parseActionPayload).toHaveBeenCalledWith('wp_draft', expect.any(Object), NOW, { stored: true })
    const ctx = (exec.execute as jest.Mock).mock.calls[0][0]
    expect(ctx).toMatchObject({
      agencyId: 'agA',
      userId: 'u1',
      now: NOW,
      proposal: { id: 'a1', clientAccountId: 'c1', chatId: 'chat1', messageId: 'm1', agentKey: 'content', targetId: null },
      payload: { type: 'post', title: 'Roof repair costs' },
    })
    expect(ctx.approval).toBeUndefined()
  })

  it('two approvals claim once', async () => {
    const [a, b] = await Promise.all([
      approveAction('agA', 'a1', 'u1', 0, undefined, deps()),
      approveAction('agA', 'a1', 'u2', 0, undefined, deps()),
    ])
    const results = [a, b].map((r) => (r.ok ? 'DONE' : r.error)).sort()
    expect(results).toEqual(['DONE', ALREADY_APPROVED].sort())
    expect(exec.execute).toHaveBeenCalledTimes(1)
    expect(row()).toMatchObject({ status: 'DONE', attempts: 1 })
  })

  it('approve after an edit refuses', async () => {
    // The edit lands between the read (version 0) and the claim.
    loadAgency.mockImplementationOnce(async () => {
      expect(await editAction('agA', 'a1', 'u1', { type: 'post', title: 'New title', markdown: 'New text.' }, 0, { now })).toEqual({
        ok: true,
        version: 1,
      })
      return ALL_ON
    })
    expect(await approveAction('agA', 'a1', 'u1', 0, undefined, deps())).toEqual({ ok: false, error: APPROVE_CHANGED, status: 'PENDING' })
    expect(exec.preflight).not.toHaveBeenCalled()
    expect(exec.execute).not.toHaveBeenCalled()
    expect(row()).toMatchObject({ status: 'PENDING', version: 1, attempts: 0, payload: { title: 'New title' } })
  })

  it('approve on a version other than the one the card showed refuses, before any claim', async () => {
    // Staff A's card shows version 0; staff B's edit made it version 1 with new text.
    store.proposals = [action({ version: 1, payload: { type: 'post', title: 'Text A never saw', markdown: 'M' } })]
    expect(APPROVE_CHANGED).toBe('This action changed. Look at it again before approving.')
    expect(await approveAction('agA', 'a1', 'u1', 0, undefined, deps())).toEqual({ ok: false, error: APPROVE_CHANGED, status: 'PENDING' })
    expect(await approveAction('agA', 'a1', 'u1', Number.NaN, undefined, deps())).toMatchObject({ error: APPROVE_CHANGED })
    expect(row()).toMatchObject({ status: 'PENDING', version: 1, attempts: 0, decidedById: null })
    expect(loadAgency).not.toHaveBeenCalled()
    expect(exec.preflight).not.toHaveBeenCalled()
    expect(exec.execute).not.toHaveBeenCalled()

    // On the version it now shows, it runs.
    expect(await approveAction('agA', 'a1', 'u1', 1, undefined, deps())).toMatchObject({ ok: true, status: 'DONE' })
  })

  it('a stale sweep between the claim and the target save stops the executor before it sends', async () => {
    const send = jest.fn()
    const log = jest.spyOn(console, 'error').mockImplementation(() => {})
    ;(exec.execute as jest.Mock).mockImplementationOnce(async (ctx) => {
      // The executor hung past 15 minutes: a page load swept the row FAILED meanwhile.
      await failStaleActions(tenantDb('agA') as unknown as TenantDb, { chatId: 'chat1' }, at(16 * MIN))
      await ctx.saveTarget('t1')
      send()
      return { ok: true as const }
    })
    expect(await approveAction('agA', 'a1', 'u1', 0, undefined, deps())).toEqual({ ok: false, error: STALE_ACTION_ERROR, status: 'FAILED' })
    expect(send).not.toHaveBeenCalled()
    // Nothing written over the sweep: no target, the check-first text stays.
    expect(row()).toMatchObject({ status: 'FAILED', error: STALE_ACTION_ERROR, targetId: null, attempts: 1 })

    // Approving again runs once, from scratch.
    expect(await approveAction('agA', 'a1', 'u2', 0, undefined, deps())).toMatchObject({ ok: true, status: 'DONE' })
    expect(row()).toMatchObject({ status: 'DONE', attempts: 2 })
    log.mockRestore()
  })

  it('a late run whose row another approval re-claimed leaves that approval alone', async () => {
    const send = jest.fn()
    const log = jest.spyOn(console, 'error').mockImplementation(() => {})
    ;(exec.execute as jest.Mock).mockImplementationOnce(async (ctx) => {
      // Swept, then approved again by u2 (a new claim with its own startedAt), all while this run hung.
      Object.assign(row(), { status: 'RUNNING', startedAt: at(20 * MIN), decidedById: 'u2', targetId: null })
      await ctx.saveTarget('t1')
      send()
      return { ok: true as const }
    })
    expect(await approveAction('agA', 'a1', 'u1', 0, undefined, deps())).toEqual({ ok: false, error: STALE_ACTION_ERROR, status: 'RUNNING' })
    expect(send).not.toHaveBeenCalled()
    expect(row()).toMatchObject({ status: 'RUNNING', decidedById: 'u2', targetId: null })
    log.mockRestore()
  })

  it('past schedule refuses before claim', async () => {
    store.proposals = [
      action({ actionKind: 'gbp_post', payload: { body: 'Spring offer.', scheduledFor: at(-60 * MIN).toISOString() } }),
    ]
    expect(await approveAction('agA', 'a1', 'u1', 0, undefined, deps())).toEqual({
      ok: false,
      error: 'The scheduled time has passed. Edit the time or clear it.',
      status: 'PENDING',
    })
    expect(row()).toMatchObject({ status: 'PENDING', attempts: 0, decidedById: null })
    expect(exec.preflight).not.toHaveBeenCalled()
  })

  it('a stored payload that no longer parses needs an edit, status unchanged', async () => {
    store.proposals = [action({ payload: { type: 'post', title: '' } })]
    expect(await approveAction('agA', 'a1', 'u1', 0, undefined, deps())).toEqual({ ok: false, error: NEEDS_EDIT, status: 'PENDING' })
    expect(row()).toMatchObject({ status: 'PENDING', attempts: 0 })
  })

  it('preflight error marks FAILED', async () => {
    ;(exec.preflight as jest.Mock).mockResolvedValueOnce({ error: 'Connect WordPress first.', detail: 'no login' })
    expect(await approveAction('agA', 'a1', 'u1', 0, undefined, deps())).toEqual({
      ok: false,
      error: 'Connect WordPress first.',
      status: 'FAILED',
    })
    expect(row()).toMatchObject({ status: 'FAILED', error: 'Connect WordPress first.', errorDetail: 'no login', attempts: 1 })
    expect(exec.execute).not.toHaveBeenCalled()

    expect(await approveAction('agA', 'a1', 'u2', 0, undefined, deps())).toMatchObject({ ok: true, status: 'DONE' })
    expect(row()).toMatchObject({ status: 'DONE', attempts: 2, error: null, errorDetail: null, decidedById: 'u2' })
  })

  it('approve again reuses the target', async () => {
    ;(exec.execute as jest.Mock).mockImplementationOnce(async (ctx) => {
      await ctx.saveTarget('t1')
      return { ok: false, error: 'Sending to WordPress failed. Try again.', detail: 'HTTP 502' }
    })
    expect(await approveAction('agA', 'a1', 'u1', 0, undefined, deps())).toEqual({
      ok: false,
      error: 'Sending to WordPress failed. Try again.',
      status: 'FAILED',
    })
    expect(row()).toMatchObject({ status: 'FAILED', targetId: 't1', errorDetail: 'HTTP 502' })

    await approveAction('agA', 'a1', 'u1', 0, undefined, deps())
    const second = (exec.execute as jest.Mock).mock.calls[1][0]
    expect(second.proposal.targetId).toBe('t1')
    expect(row()).toMatchObject({ status: 'DONE', targetId: 't1', attempts: 2 })
  })

  it('thrown executor error stores a public text', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {})
    ;(exec.execute as jest.Mock).mockRejectedValueOnce(new TypeError('socket hang up'))
    expect(await approveAction('agA', 'a1', 'u1', 0, undefined, deps())).toEqual({ ok: false, error: GENERIC_FAIL, status: 'FAILED' })
    expect(row().error).toBe(GENERIC_FAIL)
    expect(row().errorDetail).toContain('TypeError')
    expect(row().errorDetail).not.toMatch(/\n\s+at /)
    log.mockRestore()
  })

  it('a long error detail is cut to 500 characters', async () => {
    ;(exec.execute as jest.Mock).mockResolvedValueOnce({ ok: false, error: 'Failed.', detail: 'x'.repeat(900) })
    await approveAction('agA', 'a1', 'u1', 0, undefined, deps())
    expect((row().errorDetail as string).length).toBe(500)
  })

  it('stale RUNNING becomes FAILED', async () => {
    store.proposals = [
      action({ id: 'a1', status: 'RUNNING', startedAt: at(-16 * MIN), attempts: 1, targetId: 't1' }),
      action({ id: 'a2', status: 'RUNNING', startedAt: at(-5 * MIN), attempts: 1 }),
    ]
    // The stale one reads FAILED with the check-first text; the fresh one is still running.
    const db = tenantDb('agA') as unknown as TenantDb
    expect(await failStaleActions(db, { chatId: 'chat1' }, NOW)).toBe(1)
    expect(row('a1')).toMatchObject({ status: 'FAILED', error: STALE_ACTION_ERROR })
    expect(row('a1').finishedAt).toEqual(NOW)
    expect(row('a2').status).toBe('RUNNING')
    expect(await approveAction('agA', 'a2', 'u1', 0, undefined, deps())).toEqual({ ok: false, error: ALREADY_APPROVED, status: 'RUNNING' })
    expect(exec.execute).not.toHaveBeenCalled()

    // Approve itself fails a dead RUNNING row first, then claims it and reuses its target.
    store.proposals[0] = action({ id: 'a1', status: 'RUNNING', startedAt: at(-16 * MIN), attempts: 1, targetId: 't1' })
    expect(await approveAction('agA', 'a1', 'u1', 0, undefined, deps())).toMatchObject({ ok: true, status: 'DONE' })
    expect((exec.execute as jest.Mock).mock.calls[0][0].proposal.targetId).toBe('t1')
    expect(row('a1')).toMatchObject({ status: 'DONE', attempts: 2 })
  })

  it('failStaleActions by client leaves other clients alone', async () => {
    store.proposals = [action({ id: 'a1', status: 'RUNNING', startedAt: at(-20 * MIN) })]
    const db = tenantDb('agA') as unknown as TenantDb
    expect(await failStaleActions(db, { clientAccountId: 'c2' }, NOW)).toBe(0)
    expect(await failStaleActions(db, { clientAccountId: 'c1' }, NOW)).toBe(1)
  })

  it('feature off refuses without a claim', async () => {
    store.proposals = [action({ actionKind: 'gbp_post', payload: { body: 'Spring offer.' } })]
    loadAgency.mockResolvedValueOnce({ ...ALL_ON, features: ['tool:agents'] })
    expect(await approveAction('agA', 'a1', 'u1', 0, undefined, deps())).toEqual({
      ok: false,
      error: 'Business Profile is off for this agency.',
      status: 'PENDING',
    })
    expect(row()).toMatchObject({ status: 'PENDING', attempts: 0 })
    expect(exec.preflight).not.toHaveBeenCalled()
  })

  it('approving a TEAM wp_draft works without tool:agents; an AGENCY one is refused', async () => {
    store.proposals = [action({ id: 'a1', access: 'AGENCY' }), action({ id: 'a2', access: 'TEAM' })]
    loadAgency.mockResolvedValue({ ...ALL_ON, features: [] })
    expect(await approveAction('agA', 'a1', 'u1', 0, undefined, deps())).toEqual({
      ok: false,
      error: 'AI agents are off for this agency.',
      status: 'PENDING',
    })
    expect(exec.preflight).not.toHaveBeenCalled()
    expect(await approveAction('agA', 'a2', 'u1', 0, undefined, deps())).toMatchObject({ ok: true, status: 'DONE' })
  })

  it('a TEAM gbp_post still needs tool:gbp', async () => {
    store.proposals = [action({ access: 'TEAM', actionKind: 'gbp_post', payload: { body: 'Spring offer.' } })]
    loadAgency.mockResolvedValue({ ...ALL_ON, features: ['tool:agents'] })
    expect(await approveAction('agA', 'a1', 'u1', 0, undefined, deps())).toMatchObject({ ok: false, error: 'Business Profile is off for this agency.' })
    expect(exec.preflight).not.toHaveBeenCalled()
  })

  it('a cancelled client refuses without a claim', async () => {
    store.proposals = [action({ clientAccountId: 'c2' })]
    expect(await approveAction('agA', 'a1', 'u1', 0, undefined, deps())).toEqual({ ok: false, error: CLIENT_INACTIVE, status: 'PENDING' })
    expect(row()).toMatchObject({ status: 'PENDING', attempts: 0 })
  })

  it('no executor gives NOT_AVAILABLE', async () => {
    store.proposals = [action({ actionKind: 'seo_fix' })]
    expect(await approveAction('agA', 'a1', 'u1', 0, undefined, deps())).toEqual({ ok: false, error: NOT_AVAILABLE, status: 'PENDING' })
    expect(NOT_AVAILABLE).toBe("This kind of action isn't available yet.")
    expect(loadAgency).not.toHaveBeenCalled()
    expect(row()).toMatchObject({ status: 'PENDING', attempts: 0 })
  })

  it('DONE and DISMISSED rows are refused', async () => {
    store.proposals = [action({ id: 'a1', status: 'DONE' }), action({ id: 'a2', status: 'DISMISSED' })]
    expect(await approveAction('agA', 'a1', 'u1', 0, undefined, deps())).toEqual({ ok: false, error: ALREADY_APPROVED, status: 'DONE' })
    expect(await approveAction('agA', 'a2', 'u1', 0, undefined, deps())).toEqual({ ok: false, error: ALREADY_DISMISSED, status: 'DISMISSED' })
    expect(exec.execute).not.toHaveBeenCalled()
  })

  it('guards run in order: feature, ACTIVE client, payload, approval options, claim, preflight, execute', async () => {
    // Every guard fails at first; each run fixes one and the next refuses.
    const checkApproval = jest.fn(() => {
      calls.order.push('checkApproval')
      return 'Tick a field first.'
    })
    exec = makeExecutor({ approvalSchema: z.object({ fields: z.array(z.string()).min(1) }), checkApproval })
    store.proposals = [action({ clientAccountId: 'c2', payload: { type: 'post', title: '' } })]
    loadAgency.mockResolvedValueOnce({ ...ALL_ON, features: [] })
    expect((await approveAction('agA', 'a1', 'u1', 0, { fields: ['x'] }, deps())).ok).toBe(false)
    expect(parseActionPayload).not.toHaveBeenCalled()

    expect(await approveAction('agA', 'a1', 'u1', 0, { fields: ['x'] }, deps())).toMatchObject({ error: CLIENT_INACTIVE })
    expect(parseActionPayload).not.toHaveBeenCalled()

    store.clients[1].status = 'ACTIVE'
    expect(await approveAction('agA', 'a1', 'u1', 0, { fields: ['x'] }, deps())).toMatchObject({ error: NEEDS_EDIT })
    expect(checkApproval).not.toHaveBeenCalled()

    row().payload = { type: 'post', title: 'T', markdown: 'M' }
    expect(await approveAction('agA', 'a1', 'u1', 0, { fields: ['x'] }, deps())).toMatchObject({ error: 'Tick a field first.' })
    expect(row()).toMatchObject({ status: 'PENDING', attempts: 0 })

    checkApproval.mockImplementation(() => {
      calls.order.push('checkApproval')
      return null as never
    })
    calls.order = []
    expect(await approveAction('agA', 'a1', 'u1', 0, { fields: ['x'] }, deps())).toMatchObject({ ok: true })
    expect(calls.order).toEqual(['feature', 'checkApproval', 'preflight', 'execute'])
  })

  it('approval options go through the executor schema', async () => {
    const checkApproval = jest.fn((_p: unknown, a: unknown) => ((a as { fields: string[] }).fields.includes('categories') ? 'Confirm the category change first.' : null))
    const withSchema = makeExecutor({
      approvalSchema: z.object({ fields: z.array(z.string()).min(1), confirm: z.boolean().optional() }),
      checkApproval,
    })
    const plain = makeExecutor()
    const exs = { wp_draft: withSchema, gbp_post: plain }
    store.proposals = [action({ id: 'a1' }), action({ id: 'a2', actionKind: 'gbp_post', payload: { body: 'Spring offer.' } })]

    // A kind's own rule on the options: its text, status unchanged.
    expect(await approveAction('agA', 'a1', 'u1', 0, { fields: ['categories'] }, { executors: exs, now })).toEqual({
      ok: false,
      error: 'Confirm the category change first.',
      status: 'PENDING',
    })
    expect(row('a1')).toMatchObject({ status: 'PENDING', attempts: 0, approval: null })

    // Options that don't fit the schema need an edit.
    expect(await approveAction('agA', 'a1', 'u1', 0, { fields: [] }, { executors: exs, now })).toMatchObject({ error: NEEDS_EDIT })
    expect(await approveAction('agA', 'a1', 'u1', 0, undefined, { executors: exs, now })).toMatchObject({ error: NEEDS_EDIT })

    // Parsed options (unknown keys stripped) reach the executor and are stored on the claim.
    expect(await approveAction('agA', 'a1', 'u1', 0, { fields: ['description'], extra: 1 }, { executors: exs, now })).toMatchObject({
      ok: true,
    })
    expect((withSchema.execute as jest.Mock).mock.calls[0][0].approval).toEqual({ fields: ['description'] })
    expect(row('a1').approval).toEqual({ fields: ['description'] })

    // A kind without a schema takes no options.
    expect(await approveAction('agA', 'a2', 'u1', 0, { fields: ['description'] }, { executors: exs, now })).toEqual({
      ok: false,
      error: NEEDS_EDIT,
      status: 'PENDING',
    })
    expect(row('a2')).toMatchObject({ status: 'PENDING', attempts: 0 })
    expect(plain.preflight).not.toHaveBeenCalled()
  })
})

describe('editAction', () => {
  it('stores the re-parsed payload with version + 1 and clears the error', async () => {
    store.proposals = [action({ status: 'FAILED', error: 'Failed.', errorDetail: 'd', version: 2 })]
    expect(await editAction('agA', 'a1', 'u1', { type: 'page', title: 'About us', markdown: 'Text.', junk: 1 }, 2, { executors: executors(), now })).toEqual({
      ok: true,
      version: 3,
    })
    expect(row()).toMatchObject({ status: 'PENDING', version: 3, error: null, errorDetail: null })
    expect(row().payload).toEqual({ type: 'page', title: 'About us', markdown: 'Text.' })
  })

  it('refuses a stale version, a bad payload and a past schedule, changing nothing', async () => {
    expect(await editAction('agA', 'a1', 'u1', { type: 'post', title: 'T', markdown: 'M' }, 5, { now })).toEqual({ ok: false, error: CHANGED })
    expect(await editAction('agA', 'a1', 'u1', { type: 'post', title: '', markdown: 'M' }, 0, { now })).toEqual({
      ok: false,
      error: 'title: Title is required.',
    })
    store.proposals = [action({ actionKind: 'gbp_post', payload: { body: 'Spring offer.' } })]
    expect(await editAction('agA', 'a1', 'u1', { body: 'Spring offer.', scheduledFor: at(MIN).toISOString() }, 0, { now })).toEqual({
      ok: false,
      error: 'The scheduled time has passed. Edit the time or clear it.',
    })
    expect(row()).toMatchObject({ version: 0, payload: { body: 'Spring offer.' } })
  })

  it('only from PENDING or FAILED', async () => {
    store.proposals = [action({ id: 'a1', status: 'DONE' }), action({ id: 'a2', status: 'DISMISSED' }), action({ id: 'a3', status: 'RUNNING' })]
    const p = { type: 'post', title: 'T', markdown: 'M' }
    expect(await editAction('agA', 'a1', 'u1', p, 0, { now })).toEqual({ ok: false, error: ALREADY_APPROVED })
    expect(await editAction('agA', 'a2', 'u1', p, 0, { now })).toEqual({ ok: false, error: ALREADY_DISMISSED })
    expect(await editAction('agA', 'a3', 'u1', p, 0, { now })).toEqual({ ok: false, error: ALREADY_APPROVED })
  })

  it('keeps the stored current and re-parses as stored', async () => {
    store.proposals = [action({ payload: { type: 'post', title: 'T', markdown: 'M', current: { before: 'x' } } })]
    await editAction('agA', 'a1', 'u1', { type: 'post', title: 'T2', markdown: 'M', current: { before: 'forged' } }, 0, { now })
    expect(parseActionPayload).toHaveBeenCalledWith(
      'wp_draft',
      { type: 'post', title: 'T2', markdown: 'M', current: { before: 'x' } },
      NOW,
      { stored: true },
    )
  })

  it("a post's location stays as proposed: an edit can't move it or add one (parity 2026-12-12)", async () => {
    store.proposals = [action({ actionKind: 'gbp_post', payload: { body: 'Hi', locationId: '456', locationTitle: 'Acme Gutters' } })]
    await editAction('agA', 'a1', 'u1', { body: 'Hi there', locationId: '999', locationTitle: 'Forged' }, 0, { now })
    expect(parseActionPayload).toHaveBeenLastCalledWith('gbp_post', { body: 'Hi there', locationId: '456', locationTitle: 'Acme Gutters' }, NOW, { stored: true })
    store.proposals = [action({ actionKind: 'gbp_post', payload: { body: 'Hi' } })]
    await editAction('agA', 'a1', 'u1', { body: 'Hi there', locationId: '999' }, 0, { now })
    expect(parseActionPayload).toHaveBeenLastCalledWith('gbp_post', { body: 'Hi there' }, NOW, { stored: true })
  })

  it('edit on FAILED discards the target', async () => {
    const discardTarget = jest.fn(async () => {})
    exec = makeExecutor({ discardTarget })
    store.proposals = [action({ status: 'FAILED', targetId: 't1', error: 'Failed.' })]
    expect(await editAction('agA', 'a1', 'u1', { type: 'post', title: 'T2', markdown: 'M' }, 0, { executors: executors(), now })).toEqual({
      ok: true,
      version: 1,
    })
    expect(discardTarget).toHaveBeenCalledTimes(1)
    expect((discardTarget.mock.calls[0] as unknown[])[0]).toMatchObject({
      targetId: 't1',
      agencyId: 'agA',
      userId: 'u1',
      proposal: { id: 'a1', targetId: 't1' },
    })
    // A successful discard clears the target.
    expect(row()).toMatchObject({ status: 'PENDING', targetId: null, version: 1, error: null })
  })

  it('edit refused with a target and no discardTarget', async () => {
    store.proposals = [action({ status: 'FAILED', targetId: 't1', error: 'Failed.' })]
    expect(ALREADY_CREATED).toBe('This action already created something. Dismiss it and ask again.')
    // The kind has an executor without discardTarget, then no executor at all.
    expect(await editAction('agA', 'a1', 'u1', { type: 'post', title: 'T2', markdown: 'M' }, 0, { executors: executors(), now })).toEqual({
      ok: false,
      error: ALREADY_CREATED,
    })
    expect(await editAction('agA', 'a1', 'u1', { type: 'post', title: 'T2', markdown: 'M' }, 0, { executors: {}, now })).toEqual({
      ok: false,
      error: ALREADY_CREATED,
    })
    expect(row()).toMatchObject({ status: 'FAILED', targetId: 't1', version: 0, error: 'Failed.', payload: { title: 'Roof repair costs' } })
  })

  it('a target with channels already posted refuses the edit', async () => {
    const discardTarget = jest.fn(async () => {})
    const hasPublishedParts = jest.fn(async () => true)
    exec = makeExecutor({ discardTarget, hasPublishedParts })
    store.proposals = [action({ status: 'FAILED', targetId: 't1' })]
    expect(await editAction('agA', 'a1', 'u1', { type: 'post', title: 'T2', markdown: 'M' }, 0, { executors: executors(), now })).toEqual({
      ok: false,
      error: PUBLISHED_PARTS,
    })
    expect(PUBLISHED_PARTS).toBe('Some channels already posted. Dismiss this and ask again.')
    expect(hasPublishedParts).toHaveBeenCalledWith(expect.anything(), 't1')
    expect(discardTarget).not.toHaveBeenCalled()
    expect(row()).toMatchObject({ status: 'FAILED', targetId: 't1', version: 0 })
  })

  it('a target that already went out refuses the edit', async () => {
    const discardTarget = jest.fn(async () => 'kept' as const)
    exec = makeExecutor({ discardTarget })
    store.proposals = [action({ status: 'FAILED', targetId: 't1', error: 'Failed.' })]
    expect(ALREADY_OUT).toBe('This action already went out. Dismiss it and ask again.')
    expect(await editAction('agA', 'a1', 'u1', { type: 'post', title: 'T2', markdown: 'M' }, 0, { executors: executors(), now })).toEqual({
      ok: false,
      error: ALREADY_OUT,
    })
    expect(discardTarget).toHaveBeenCalledTimes(1)
    expect(row()).toMatchObject({ status: 'FAILED', targetId: 't1', version: 0, payload: { title: 'Roof repair costs' } })
  })

  it('a failed discard keeps the target and changes nothing', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {})
    exec = makeExecutor({ discardTarget: jest.fn(async () => Promise.reject(new Error('drive down'))) })
    store.proposals = [action({ status: 'FAILED', targetId: 't1' })]
    expect(await editAction('agA', 'a1', 'u1', { type: 'post', title: 'T2', markdown: 'M' }, 0, { executors: executors(), now })).toEqual({
      ok: false,
      error: GENERIC_FAIL,
    })
    expect(row()).toMatchObject({ status: 'FAILED', targetId: 't1', version: 0 })
    log.mockRestore()
  })
})

describe('dismissAction', () => {
  it('dismiss from PENDING', async () => {
    expect(await dismissAction('agA', 'a1', 'u1', { now })).toEqual({ ok: true })
    expect(row()).toMatchObject({ status: 'DISMISSED', decidedById: 'u1' })
    expect(row().decidedAt).toEqual(NOW)
  })

  it('dismiss from FAILED', async () => {
    const discardTarget = jest.fn(async () => {})
    exec = makeExecutor({ discardTarget })
    store.proposals = [action({ status: 'FAILED', targetId: 't1' })]
    expect(await dismissAction('agA', 'a1', 'u1', { executors: executors(), now })).toEqual({ ok: true })
    expect((discardTarget.mock.calls[0] as unknown[])[0]).toMatchObject({ targetId: 't1', userId: 'u1' })
    // A successful discard clears the target.
    expect(row()).toMatchObject({ status: 'DISMISSED', decidedById: 'u1', targetId: null })
  })

  it('dismiss keeps targetId when there is no discardTarget', async () => {
    store.proposals = [action({ id: 'a1', status: 'FAILED', targetId: 't1' }), action({ id: 'a2', actionKind: 'seo_fix', status: 'FAILED', targetId: 't2' })]
    expect(await dismissAction('agA', 'a1', 'u1', { executors: executors(), now })).toEqual({ ok: true })
    expect(await dismissAction('agA', 'a2', 'u1', { executors: executors(), now })).toEqual({ ok: true })
    expect(row('a1')).toMatchObject({ status: 'DISMISSED', decidedById: 'u1', targetId: 't1' })
    expect(row('a2')).toMatchObject({ status: 'DISMISSED', targetId: 't2' })
  })

  it('dismiss succeeds and keeps targetId when the target already went out or is going out', async () => {
    const discardTarget = jest.fn(async () => 'kept' as const)
    exec = makeExecutor({ discardTarget })
    store.proposals = [action({ status: 'FAILED', targetId: 't1', error: 'HighLevel may have received this post.' })]
    expect(await dismissAction('agA', 'a1', 'u1', { executors: executors(), now })).toEqual({ ok: true })
    expect(row()).toMatchObject({ status: 'DISMISSED', decidedById: 'u1', targetId: 't1' })
    // A dismissed row can't be approved again.
    expect(await approveAction('agA', 'a1', 'u1', 0, undefined, deps())).toMatchObject({ ok: false, error: ALREADY_DISMISSED })
  })

  it('a failed discard keeps the target and the row', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {})
    exec = makeExecutor({ discardTarget: jest.fn(async () => Promise.reject(new Error('drive down'))) })
    store.proposals = [action({ status: 'FAILED', targetId: 't1' })]
    expect(await dismissAction('agA', 'a1', 'u1', { executors: executors(), now })).toEqual({ ok: false, error: GENERIC_FAIL })
    expect(row()).toMatchObject({ status: 'FAILED', targetId: 't1', decidedById: null })
    log.mockRestore()
  })

  it('DONE, RUNNING and DISMISSED rows are refused', async () => {
    store.proposals = [action({ id: 'a1', status: 'DONE' }), action({ id: 'a2', status: 'RUNNING' }), action({ id: 'a3', status: 'DISMISSED' })]
    expect(await dismissAction('agA', 'a1', 'u1', { now })).toEqual({ ok: false, error: ALREADY_APPROVED })
    expect(await dismissAction('agA', 'a2', 'u1', { now })).toEqual({ ok: false, error: ALREADY_APPROVED })
    expect(await dismissAction('agA', 'a3', 'u1', { now })).toEqual({ ok: false, error: ALREADY_DISMISSED })
  })
})

describe('cancelActionSchedule', () => {
  it('cancel only for DONE with a cancellable target', async () => {
    const cancelScheduled = jest.fn(async () => ({ ok: true as const }))
    const isCancellable = jest.fn(async (_db: unknown, id: string) => id === 't1')
    exec = makeExecutor({ cancelScheduled, isCancellable })
    store.proposals = [
      action({ id: 'a1', status: 'PENDING' }),
      action({ id: 'a2', status: 'DONE', targetId: null }),
      action({ id: 'a3', status: 'DONE', targetId: 't2' }),
      action({ id: 'a4', status: 'DONE', targetId: 't1', resultUrl: 'https://example.test/p', resultNote: 'Scheduled for 2026-12-20T09:00:00Z.' }),
    ]
    for (const id of ['a1', 'a2', 'a3']) {
      expect(await cancelActionSchedule('agA', id, 'u1', { executors: executors(), now })).toMatchObject({ ok: false, error: NOT_CANCELLABLE })
    }
    expect(cancelScheduled).not.toHaveBeenCalled()

    expect(await cancelActionSchedule('agA', 'a4', 'u1', { executors: executors(), now })).toEqual({
      ok: true,
      status: 'DONE',
      url: 'https://example.test/p',
      note: 'Schedule cancelled.',
    })
    expect((cancelScheduled.mock.calls[0] as unknown[])[0]).toMatchObject({ targetId: 't1', userId: 'u1' })
    expect(row('a4')).toMatchObject({ status: 'DONE', resultNote: 'Schedule cancelled.' })
  })

  it('a kind without cancelScheduled is refused', async () => {
    store.proposals = [action({ status: 'DONE', targetId: 't1' })]
    expect(await cancelActionSchedule('agA', 'a1', 'u1', { executors: executors(), now })).toMatchObject({ ok: false, error: NOT_CANCELLABLE })
  })

  it("a refused cancel keeps the row and returns the executor's text", async () => {
    exec = makeExecutor({ cancelScheduled: jest.fn(async () => ({ ok: false as const, error: 'Already handled' })) })
    store.proposals = [action({ status: 'DONE', targetId: 't1', resultNote: 'Scheduled.' })]
    expect(await cancelActionSchedule('agA', 'a1', 'u1', { executors: executors(), now })).toEqual({
      ok: false,
      error: 'Already handled',
      status: 'DONE',
    })
    expect(row()).toMatchObject({ status: 'DONE', resultNote: 'Scheduled.' })
  })
})

describe('wentLiveAt', () => {
  const DONE_AT = at(3 * MIN)
  const LATER = at(2 * 24 * 60 * MIN)
  /** The claim reads NOW; the action finishes three minutes later. */
  const slow = () => {
    let n = 0
    return { executors: executors(), now: () => (n++ < 2 ? NOW : DONE_AT) }
  }
  const liveNow = () => ({ at: jest.fn(async (ctx: { now: Date }) => ctx.now) })
  /** An executor whose post reached some channels, then failed. */
  const partly = (over: Partial<ActionExecutor> = {}) =>
    makeExecutor({
      execute: jest.fn(async (ctx) => {
        await ctx.saveTarget('t1')
        return { ok: false as const, error: 'Posted to Facebook. Instagram failed.' }
      }),
      hasPublishedParts: jest.fn(async () => true),
      live: liveNow(),
      ...over,
    })

  it('done, posted now: the finish time, not the time the run started', async () => {
    exec = makeExecutor({ live: liveNow() })
    await approveAction('agA', 'a1', 'u1', 0, undefined, slow())
    expect(row()).toMatchObject({ status: 'DONE', startedAt: NOW, finishedAt: DONE_AT, wentLiveAt: DONE_AT })
  })

  it('done, scheduled: the scheduled time, read from the saved target', async () => {
    const live = { at: jest.fn(async () => LATER) }
    exec = makeExecutor({
      live,
      execute: jest.fn(async (ctx) => {
        await ctx.saveTarget('t1')
        return { ok: true as const }
      }),
    })
    await approveAction('agA', 'a1', 'u1', 0, undefined, slow())
    expect(row()).toMatchObject({ status: 'DONE', finishedAt: DONE_AT, wentLiveAt: LATER })
    expect(live.at).toHaveBeenCalledWith(expect.objectContaining({ now: DONE_AT }), 't1')
  })

  it('failed, but some channels posted: the finish time', async () => {
    exec = partly()
    await approveAction('agA', 'a1', 'u1', 0, undefined, slow())
    expect(row()).toMatchObject({ status: 'FAILED', wentLiveAt: DONE_AT })
  })

  it('failed with nothing posted, or before there is a target: stays null', async () => {
    exec = partly({ hasPublishedParts: jest.fn(async () => false) })
    await approveAction('agA', 'a1', 'u1', 0, undefined, slow())
    expect(row()).toMatchObject({ status: 'FAILED', targetId: 't1', wentLiveAt: null })
    store.proposals = [action()]
    exec = partly({ preflight: jest.fn(async () => ({ error: 'Connect it first.' })) })
    await approveAction('agA', 'a1', 'u1', 0, undefined, slow())
    expect(row()).toMatchObject({ status: 'FAILED', targetId: null, wentLiveAt: null })
  })

  it('already set by an earlier attempt: kept, whether this one fails or finishes', async () => {
    const first = at(-60 * MIN)
    for (const over of [{}, { execute: jest.fn(async () => ({ ok: true as const })) }]) {
      store.proposals = [action({ status: 'FAILED', targetId: 't1', wentLiveAt: first })]
      exec = partly(over)
      await approveAction('agA', 'a1', 'u1', 0, undefined, slow())
      expect(row()).toMatchObject({ attempts: 1, wentLiveAt: first })
    }
  })

  it('an attempt that finished between this read and this claim keeps its time too', async () => {
    const first = at(-MIN)
    loadAgency.mockImplementationOnce(async () => {
      row().wentLiveAt = first
      return ALL_ON
    })
    exec = partly()
    await approveAction('agA', 'a1', 'u1', 0, undefined, slow())
    expect(row()).toMatchObject({ attempts: 1, wentLiveAt: first })
  })

  it('schedule cancelled: null again', async () => {
    exec = makeExecutor({ live: liveNow(), cancelScheduled: jest.fn(async () => ({ ok: true as const })) })
    store.proposals = [action({ status: 'DONE', targetId: 't1', wentLiveAt: LATER })]
    expect(await cancelActionSchedule('agA', 'a1', 'u1', deps())).toMatchObject({ ok: true })
    expect(row()).toMatchObject({ status: 'DONE', wentLiveAt: null })
  })

  it('a kind with no `live` (a draft, an SEO fix, a Drive file) never sets it', async () => {
    await approveAction('agA', 'a1', 'u1', 0, undefined, slow())
    expect(row()).toMatchObject({ status: 'DONE', wentLiveAt: null })
  })

  it('a run failed as stale sets none', async () => {
    store.proposals = [action({ status: 'RUNNING', startedAt: at(-16 * MIN), targetId: 't1' })]
    await failStaleActions(tenantDb('agA') as unknown as TenantDb, { chatId: 'chat1' }, NOW)
    expect(row()).toMatchObject({ status: 'FAILED', wentLiveAt: null })
  })

  it('a live time that can not be read leaves it null and the action DONE', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {})
    exec = makeExecutor({ live: { at: jest.fn(async () => Promise.reject(new Error('db down'))) } })
    expect(await approveAction('agA', 'a1', 'u1', 0, undefined, slow())).toMatchObject({ ok: true, status: 'DONE' })
    expect(row()).toMatchObject({ status: 'DONE', wentLiveAt: null })
    log.mockRestore()
  })
})

describe('two agencies', () => {
  it("agency B can't approve, edit, dismiss or cancel agency A's action", async () => {
    const discardTarget = jest.fn(async () => {})
    const cancelScheduled = jest.fn(async () => ({ ok: true as const }))
    exec = makeExecutor({ discardTarget, cancelScheduled })
    store.proposals = [action({ id: 'a1', status: 'FAILED', targetId: 't1' }), action({ id: 'a2', status: 'DONE', targetId: 't2' })]
    const before = JSON.stringify(store.proposals)
    const d = { executors: executors(), now }

    expect(await approveAction('agB', 'a1', 'uB', 0, undefined, d)).toEqual({ ok: false, error: NOT_FOUND })
    expect(await editAction('agB', 'a1', 'uB', { type: 'post', title: 'T', markdown: 'M' }, 0, d)).toEqual({ ok: false, error: NOT_FOUND })
    expect(await dismissAction('agB', 'a1', 'uB', d)).toEqual({ ok: false, error: NOT_FOUND })
    expect(await cancelActionSchedule('agB', 'a2', 'uB', d)).toEqual({ ok: false, error: NOT_FOUND })
    expect(tenantDb).toHaveBeenCalledWith('agB')
    expect(tenantDb).not.toHaveBeenCalledWith('agA')

    expect(JSON.stringify(store.proposals)).toBe(before)
    for (const fn of [exec.preflight, exec.execute, discardTarget, cancelScheduled, loadAgency]) expect(fn).not.toHaveBeenCalled()

    // Agency A, on its own row, gets through.
    expect(await dismissAction('agA', 'a1', 'uA', d)).toEqual({ ok: true })
  })

  it('a missing id and a non-ACTION proposal are Not found', async () => {
    store.proposals = [action({ id: 'b1', kind: 'BRAIN_UPDATE', actionKind: null })]
    expect(await approveAction('agA', 'nope', 'u1', 0, undefined, deps())).toEqual({ ok: false, error: NOT_FOUND })
    expect(await approveAction('agA', 'b1', 'u1', 0, undefined, deps())).toEqual({ ok: false, error: NOT_FOUND })
    expect(await dismissAction('agA', 'b1', 'u1', { now })).toEqual({ ok: false, error: NOT_FOUND })
  })
})
