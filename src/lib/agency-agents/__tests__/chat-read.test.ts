/** @jest-environment node */
// What the chat screens read: large-file rows (W3 Task 2) and agent action cards (W3 Task 7), the
// latter against an in-memory tenantDb that scopes every model to its agency like the real one.
type Row = Record<string, unknown>
type Where = Record<string, unknown>

const portalAuth = jest.fn()
jest.mock('@/lib/auth', () => ({ portalAuth: () => portalAuth() }))
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: { blogAutomationConfig: { findMany: async () => [] } } }))
jest.mock('@/lib/agents/skills/run-broadcaster', () => ({ broadcastRunEvent: jest.fn() }))
jest.mock('@/lib/agency-agents/queue', () => ({ enqueueAgentRun: jest.fn() }))
jest.mock('@/lib/agencies/features', () => ({ featureBlockFor: jest.fn(async () => null) }))
const isCancellable = jest.fn<Promise<boolean>, [unknown, string]>(async () => true)
jest.mock('@/lib/agency-agents/actions/executors', () => ({
  ACTION_EXECUTORS: {
    gbp_post: {
      preflight: async () => null,
      execute: async () => ({ ok: true }),
      cancelScheduled: async () => ({ ok: true }),
      isCancellable: (db: unknown, id: string) => isCancellable(db, id),
    },
  },
}))

type SocialRoute = { via: 'PLATFORM' } | { via: 'HIGHLEVEL'; locationId: string; canPost: boolean }
const resolveSocialRoute = jest.fn<Promise<SocialRoute>, unknown[]>(async () => ({ via: 'PLATFORM' }))
jest.mock('@/lib/blog/social-posts', () => ({ resolveSocialRoute: (...a: unknown[]) => resolveSocialRoute(...a) }))

const db: Record<string, Row[]> = {}
const MODELS = ['clientAccount', 'agentChat', 'agentChatMessage', 'agentFile', 'agentDeliverable', 'agentProposal', 'gbpReviewRecord']
const val = (v: unknown) => (v instanceof Date ? v.getTime() : v)

function matches(row: Row, where: Where | undefined): boolean {
  if (!where) return true
  return Object.entries(where).every(([k, cond]) => {
    const v = row[k]
    if (cond === null) return v === null || v === undefined
    if (cond && typeof cond === 'object' && !(cond instanceof Date)) {
      const c = cond as { in?: unknown[]; lt?: Date; not?: unknown }
      if (c.in) return c.in.includes(v)
      if (c.lt) return v instanceof Date && v.getTime() < c.lt.getTime()
      if ('not' in c) return v !== c.not
      // Never ignore a filter this fake doesn't know: a dropped filter must show up as a failure.
      throw new Error(`The fake tenantDb doesn't know the filter on ${k}`)
    }
    return val(v) === val(cond)
  })
}

function agencyOf(model: string, row: Row): string | undefined {
  const find = (m: string, id: unknown) => db[m].find((r) => r.id === id)
  if (model === 'clientAccount' || model === 'agentChat') return row.agencyId as string
  if (model === 'agentChatMessage' || model === 'agentFile') return find('agentChat', row.chatId)?.agencyId as string | undefined
  return find('clientAccount', row.clientAccountId)?.agencyId as string | undefined
}

function sortRows(rows: Row[], orderBy: unknown): Row[] {
  const order = (Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : []) as Record<string, 'asc' | 'desc'>[]
  return [...rows].sort((a, b) => {
    for (const o of order) {
      const [k, dir] = Object.entries(o)[0]
      const x = val(a[k]) as number | string
      const y = val(b[k]) as number | string
      if (x < y) return dir === 'asc' ? -1 : 1
      if (x > y) return dir === 'asc' ? 1 : -1
    }
    return 0
  })
}

function withRelations(row: Row, select: Row | undefined): Row {
  const out = { ...row }
  if (select && 'clientAccount' in select) {
    const c = db.clientAccount.find((r) => r.id === row.clientAccountId)
    out.clientAccount = c ? { businessName: c.businessName } : null
  }
  return out
}

function fakeTenantDb(agencyId: string) {
  const model = (name: string) => {
    const scoped = (where?: Where) => db[name].filter((r) => agencyOf(name, r) === agencyId && matches(r, where))
    return {
      findFirst: async (a: { where?: Where; orderBy?: unknown; select?: Row } = {}) => {
        const r = sortRows(scoped(a.where), a.orderBy)[0]
        return r ? withRelations(r, a.select) : null
      },
      findMany: async (a: { where?: Where; orderBy?: unknown; take?: number; select?: Row } = {}) =>
        sortRows(scoped(a.where), a.orderBy)
          .slice(0, a.take ?? Infinity)
          .map((r) => withRelations(r, a.select)),
      updateMany: async (a: { where: Where; data: Row }) => {
        const rows = scoped(a.where)
        for (const r of rows) Object.assign(r, a.data)
        return { count: rows.length }
      },
    }
  }
  return Object.fromEntries(MODELS.map((m) => [m, model(m)]))
}
jest.mock('@/lib/tenant/db', () => ({ tenantDb: (id: string) => fakeTenantDb(id) }))

import { loadChatView, loadClientActions, toLargeFileViews, type ActionView } from '../chat-read'
import { getAgentAction, listClientActions } from '@/actions/agency-agent-chat'
import { STALE_ACTION_ERROR } from '../actions/run'
import { tenantDb } from '@/lib/tenant/db'
import type { PortalContext } from '@/lib/auth'

const SHA = 'e'.repeat(64)
const FINISHED = new Date('2026-12-09T10:00:00Z')

describe('toLargeFileViews', () => {
  const raw = [
    { name: 'site.zip', size: 40_000_000, sha256: SHA },
    { name: 'video.mp4', size: 90_000_000, sha256: SHA, driveFileId: 'D1', driveUrl: 'https://drive.google.com/file/d/D1/view' },
    { name: '../bad', size: 1, sha256: SHA },
  ]

  it('shows each valid file with its expiry 7 days after the run and its Drive link', () => {
    expect(toLargeFileViews(raw, FINISHED, new Date('2026-12-10T00:00:00Z'))).toEqual([
      { name: 'site.zip', size: 40_000_000, expiresAt: '2026-12-16T10:00:00.000Z', expired: false, driveUrl: null },
      { name: 'video.mp4', size: 90_000_000, expiresAt: '2026-12-16T10:00:00.000Z', expired: false, driveUrl: 'https://drive.google.com/file/d/D1/view' },
    ])
  })

  it('is expired from the 7-day mark on', () => {
    expect(toLargeFileViews(raw, FINISHED, new Date('2026-12-16T10:00:00Z')).every((f) => f.expired)).toBe(true)
  })

  it('shows nothing for an unfinished reply or a non-array', () => {
    expect(toLargeFileViews(raw, null, FINISHED)).toEqual([])
    expect(toLargeFileViews({}, FINISHED, FINISHED)).toEqual([])
  })
})

// ---- agent actions -----------------------------------------------------------------------------

const NOW = Date.now()
const at = (minAgo: number) => new Date(NOW - minAgo * 60_000)
const SOON = new Date(NOW + 2 * 24 * 60 * 60_000).toISOString()

function action(over: Row): Row {
  return {
    clientAccountId: 'cA',
    chatId: 'chatA',
    messageId: 'r1',
    agentKey: 'content',
    access: 'AGENCY',
    kind: 'ACTION',
    actionKind: 'gbp_post',
    payload: { body: 'Winter tune-ups are 20% off.', scheduledFor: SOON, imageFile: 'post.png' },
    status: 'PENDING',
    version: 0,
    targetId: null,
    resultUrl: null,
    resultNote: null,
    error: null,
    errorDetail: null,
    startedAt: null,
    createdAt: at(5),
    ...over,
  }
}

function seed() {
  for (const m of MODELS) db[m] = []
  db.clientAccount.push({ id: 'cA', agencyId: 'A', businessName: 'Acme Plumbing', brain: null })
  db.clientAccount.push({ id: 'cB', agencyId: 'B', businessName: 'Bravo Roofing', brain: null })
  db.agentChat.push({ id: 'chatA', agencyId: 'A', clientAccountId: 'cA', agentKey: 'content', access: 'AGENCY', title: 't', updatedAt: at(1) })
  db.agentChat.push({ id: 'chatB', agencyId: 'B', clientAccountId: 'cB', agentKey: 'content', access: 'AGENCY', title: 't', updatedAt: at(1) })
  const msg = (id: string, chatId: string, role: string, minAgo: number) => ({
    id, chatId, role, content: role === 'USER' ? 'Draft a post' : 'Here it is', status: role === 'USER' ? null : 'DONE',
    error: null, toolEvents: [], createdAt: at(minAgo), startedAt: null, finishedAt: at(minAgo), largeFiles: [],
    inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, costUsd: null, numTurns: null,
  })
  db.agentChatMessage.push(msg('u0', 'chatA', 'USER', 30), msg('r0', 'chatA', 'ASSISTANT', 29), msg('u1', 'chatA', 'USER', 10), msg('r1', 'chatA', 'ASSISTANT', 9))
  db.agentChatMessage.push(msg('rB', 'chatB', 'ASSISTANT', 9))
}

const staffA: PortalContext = { viewer: 'agency', userId: 'uA', agencyId: 'A', agencyRole: 'STAFF', canWrite: true }
const staffB = { viewer: 'agency', userId: 'uB', agencyId: 'B', agencyRole: 'STAFF', canWrite: true }
const memberInA = { viewer: 'team', userId: 'm1', agencyId: 'A', teamRole: 'MEMBER', canWrite: false }

const view = (agencyId: string, chatId: string, team = false) =>
  loadChatView(tenantDb(agencyId) as never, chatId, { ...(team ? memberInA : staffA), agencyId } as PortalContext)
const clientActions = (agencyId: string, clientAccountId: string) =>
  loadClientActions(tenantDb(agencyId) as never, clientAccountId, { ...staffA, agencyId } as PortalContext)

beforeEach(() => {
  jest.clearAllMocks()
  seed()
  portalAuth.mockResolvedValue(staffA)
})

describe('action cards in the chat view', () => {
  it('actions attach to their reply and leave proposals', async () => {
    db.agentProposal.push({ id: 'p1', clientAccountId: 'cA', chatId: 'chatA', messageId: 'r1', agentKey: 'content', access: 'AGENCY', kind: 'BRAIN_UPDATE', payload: { section: 'voiceTone', mode: 'append', text: 'Friendly' }, status: 'PENDING', createdAt: at(8) })
    db.agentProposal.push(action({ id: 'a1', version: 2 }))
    const v = await view('A', 'chatA')
    const reply = v!.messages.find((m) => m.id === 'r1')!
    expect(reply.proposals.map((p) => p.id)).toEqual(['p1'])
    expect(reply.actions).toHaveLength(1)
    expect(reply.actions[0]).toMatchObject({
      id: 'a1',
      actionKind: 'gbp_post',
      status: 'PENDING',
      version: 2,
      clientAccountId: 'cA',
      clientName: 'Acme Plumbing',
      agentKey: 'content',
      error: null,
      resultUrl: null,
      resultNote: null,
      canCancel: false,
      payload: { body: 'Winter tune-ups are 20% off.' },
    })
    expect(reply.actions[0].preview).toMatchObject({ title: 'Business Profile post', body: 'Winter tune-ups are 20% off.', scheduledFor: SOON, via: null })
    expect(v!.messages.find((m) => m.id === 'r0')!.actions).toEqual([])
    expect(v!.messages.find((m) => m.id === 'u1')!.actions).toEqual([])
  })

  it("a social post's preview carries the client's posting route (via line), read once per client", async () => {
    db.agentProposal.push(action({ id: 'a1', actionKind: 'social_post', payload: { text: 'Hi', channels: ['facebook'] } }))
    db.agentProposal.push(action({ id: 'a2', actionKind: 'social_post', payload: { text: 'Again', channels: ['linkedin'] } }))
    const actions = (await view('A', 'chatA'))!.messages.find((m) => m.id === 'r1')!.actions
    expect(actions.map((a) => a.preview.via)).toEqual(["Through the client's connected channels", "Through the client's connected channels"])
    expect(resolveSocialRoute).toHaveBeenCalledTimes(1)
    expect(resolveSocialRoute.mock.calls[0][1]).toBe('cA')

    resolveSocialRoute.mockResolvedValueOnce({ via: 'HIGHLEVEL', locationId: 'loc1', canPost: true })
    const ghl = (await view('A', 'chatA'))!.messages.find((m) => m.id === 'r1')!.actions
    expect(ghl[0].preview.via).toBe('Through HighLevel Social Planner')

    // A route that can't be read shows no via line instead of failing the chat.
    resolveSocialRoute.mockRejectedValueOnce(new Error('db down'))
    const err = jest.spyOn(console, 'error').mockImplementation(() => {})
    const none = (await view('A', 'chatA'))!.messages.find((m) => m.id === 'r1')!.actions
    err.mockRestore()
    expect(none[0].preview.via).toBeNull()
    // A Business Profile post never asks for a route.
    resolveSocialRoute.mockClear()
    db.agentProposal = [action({ id: 'g1' })]
    await view('A', 'chatA')
    expect(resolveSocialRoute).not.toHaveBeenCalled()
  })

  it('errorDetail only for the team', async () => {
    db.agentProposal.push(action({ id: 'a1', actionKind: 'social_post', payload: { text: 'Hi', channels: ['facebook'] }, status: 'FAILED', error: 'Posting to social channels is off right now.', errorDetail: 'raw provider text 4711' }))
    const agency = (await view('A', 'chatA', false))!.messages.find((m) => m.id === 'r1')!.actions[0]
    expect(agency.error).toBe('Posting to social channels is off right now.')
    expect('errorDetail' in agency).toBe(false)
    expect(JSON.stringify(agency)).not.toContain('4711')
    const team = (await view('A', 'chatA', true))!.messages.find((m) => m.id === 'r1')!.actions[0]
    expect(team.errorDetail).toBe('raw provider text 4711')
  })

  it('image file id resolved from the same reply', async () => {
    db.agentFile.push({ id: 'fOld', chatId: 'chatA', messageId: 'r0', name: 'post.png', size: 10, mimeType: 'image/png', createdAt: at(29) })
    db.agentFile.push({ id: 'fNew', chatId: 'chatA', messageId: 'r1', name: 'post.png', size: 10, mimeType: 'image/png', createdAt: at(9) })
    db.agentProposal.push(action({ id: 'a1' }))
    db.agentProposal.push(action({ id: 'a2', payload: { body: 'No image' } }))
    const actions = (await view('A', 'chatA'))!.messages.find((m) => m.id === 'r1')!.actions
    expect(actions.find((a) => a.id === 'a1')!.imageFileId).toBe('fNew')
    expect(actions.find((a) => a.id === 'a2')!.imageFileId).toBeNull()
  })

  it("agency B's chat view doesn't include agency A's actions", async () => {
    // A row of agency A's client that claims agency B's chat and reply.
    db.agentProposal.push(action({ id: 'aForged', chatId: 'chatB', messageId: 'rB' }))
    const b = await view('B', 'chatB')
    expect(b!.messages.flatMap((m) => m.actions)).toEqual([])
    expect(await view('B', 'chatA')).toBeNull()
  })

  it("gives an agency user nothing for our team's own chat, and the team the chat", async () => {
    db.agentChat[0].access = 'TEAM'
    expect(await view('A', 'chatA')).toBeNull()
    expect(await view('A', 'chatA', true)).toMatchObject({ access: 'TEAM', chat: { id: 'chatA', access: 'TEAM' } })
  })

  it('shows the review being answered', async () => {
    db.gbpReviewRecord.push({ id: 'g1', reviewId: 'rev1', clientAccountId: 'cA', reviewer: 'Pat', starRating: 4, comment: 'Quick and tidy.' })
    db.agentProposal.push(action({ id: 'a1', actionKind: 'gbp_review_reply', payload: { reviewId: 'rev1', text: 'Thanks, Pat!' } }))
    const a = (await view('A', 'chatA'))!.messages.find((m) => m.id === 'r1')!.actions[0]
    expect(a.preview.review).toEqual({ reviewer: 'Pat', stars: 4, comment: 'Quick and tidy.' })
    expect(a.preview.body).toBe('Thanks, Pat!')
  })

  it('canCancel comes from the executor for a DONE action with a target', async () => {
    db.agentProposal.push(action({ id: 'a1', status: 'DONE', targetId: 'post1', resultNote: 'Scheduled.' }))
    db.agentProposal.push(action({ id: 'a2', status: 'DONE', targetId: null }))
    const actions = (await view('A', 'chatA'))!.messages.find((m) => m.id === 'r1')!.actions
    expect(actions.find((a) => a.id === 'a1')!.canCancel).toBe(true)
    expect(actions.find((a) => a.id === 'a2')!.canCancel).toBe(false)
    expect(isCancellable).toHaveBeenCalledWith(expect.anything(), 'post1')
    isCancellable.mockResolvedValueOnce(false)
    expect((await view('A', 'chatA'))!.messages.find((m) => m.id === 'r1')!.actions.find((a) => a.id === 'a1')!.canCancel).toBe(false)
  })

  it('a RUNNING action older than 15 minutes reads FAILED', async () => {
    db.agentProposal.push(action({ id: 'a1', status: 'RUNNING', startedAt: at(20) }))
    const a = (await view('A', 'chatA'))!.messages.find((m) => m.id === 'r1')!.actions[0]
    expect(a).toMatchObject({ status: 'FAILED', error: STALE_ACTION_ERROR })
  })
})

describe('loadClientActions', () => {
  it('lists open actions first, then the latest 30 decided, newest first', async () => {
    db.agentProposal.push(action({ id: 'done1', status: 'DONE', createdAt: at(50) }))
    db.agentProposal.push(action({ id: 'pend', status: 'PENDING', createdAt: at(40) }))
    db.agentProposal.push(action({ id: 'dis', status: 'DISMISSED', createdAt: at(3) }))
    db.agentProposal.push(action({ id: 'fail', status: 'FAILED', createdAt: at(20) }))
    db.agentProposal.push(action({ id: 'run', status: 'RUNNING', startedAt: at(1), createdAt: at(1) }))
    for (let i = 0; i < 35; i++) db.agentProposal.push(action({ id: `old${i}`, status: 'DONE', createdAt: at(100 + i) }))
    db.agentProposal.push({ id: 'p1', clientAccountId: 'cA', chatId: 'chatA', access: 'AGENCY', kind: 'TASK', payload: {}, status: 'PENDING', createdAt: at(1) })
    const list = await clientActions('A', 'cA')
    expect(list.slice(0, 3).map((a) => a.id)).toEqual(['run', 'fail', 'pend'])
    expect(list.slice(3, 5).map((a) => a.id)).toEqual(['dis', 'done1'])
    expect(list).toHaveLength(33)
    expect(list.some((a) => a.id === 'p1')).toBe(false)
  })

  it("a profile update card carries the client's last DONE profile update, other cards none", async () => {
    const profile = (over: Row) =>
      action({ actionKind: 'gbp_profile_update', payload: { reason: 'r', description: 'New', current: { locationTitle: 'Acme', before: { description: 'Old' } } }, ...over })
    db.agentProposal.push(profile({ id: 'old', status: 'DONE', finishedAt: at(60 * 24 * 40), createdAt: at(60 * 24 * 40) }))
    db.agentProposal.push(profile({ id: 'last', status: 'DONE', finishedAt: at(60 * 24 * 10), createdAt: at(60 * 24 * 10) }))
    db.agentProposal.push(profile({ id: 'pend', status: 'PENDING', createdAt: at(2) }))
    db.agentProposal.push(action({ id: 'post', createdAt: at(1) }))
    // Agency B's done profile update on its own client never leaks into agency A's cards.
    db.agentProposal.push(profile({ id: 'bDone', clientAccountId: 'cB', chatId: 'chatB', messageId: 'rB', status: 'DONE', finishedAt: at(1) }))
    const list = await clientActions('A', 'cA')
    const byId = (id: string) => list.find((a) => a.id === id)!
    expect(byId('pend').lastProfileUpdateAt).toBe(at(60 * 24 * 10).toISOString())
    expect(byId('pend').preview.profile?.fields).toEqual(['description'])
    expect(byId('post').lastProfileUpdateAt).toBeNull()
  })

  it('fails stale RUNNING actions first', async () => {
    db.agentProposal.push(action({ id: 'a1', status: 'RUNNING', startedAt: at(16) }))
    const [a] = await clientActions('A', 'cA')
    expect(a).toMatchObject({ id: 'a1', status: 'FAILED', error: STALE_ACTION_ERROR })
  })
})

describe('action reads (portal)', () => {
  // An ActionView has an `error` key of its own; a refusal has no id.
  const isError = (r: unknown): r is { error: string } => !!r && typeof r === 'object' && 'error' in r && !('id' in r)

  it('getAgentAction returns one action; agency B on agency A\'s id gives Not found', async () => {
    db.agentProposal.push(action({ id: 'a1' }))
    const mine = await getAgentAction('a1')
    if (isError(mine)) throw new Error(mine.error)
    expect(mine).toMatchObject({ id: 'a1', status: 'PENDING', clientName: 'Acme Plumbing' })
    portalAuth.mockResolvedValue(staffB)
    expect(await getAgentAction('a1')).toEqual({ error: 'Not found.' })
    expect(await getAgentAction('missing')).toEqual({ error: 'Not found.' })
  })

  it('getAgentAction gives a non-action proposal Not found', async () => {
    db.agentProposal.push({ id: 'p1', clientAccountId: 'cA', chatId: 'chatA', access: 'AGENCY', kind: 'TASK', payload: {}, status: 'PENDING', createdAt: at(1) })
    expect(await getAgentAction('p1')).toEqual({ error: 'Not found.' })
  })

  it('a read-only team MEMBER can read and sees errorDetail; an agency user never does', async () => {
    db.agentProposal.push(action({ id: 'a1', status: 'FAILED', error: 'Failed.', errorDetail: 'raw 4711' }))
    portalAuth.mockResolvedValue(memberInA)
    const team = (await getAgentAction('a1')) as ActionView
    expect(team.errorDetail).toBe('raw 4711')
    const list = (await listClientActions('cA')) as ActionView[]
    expect(list[0].errorDetail).toBe('raw 4711')
    portalAuth.mockResolvedValue(staffA)
    const agency = (await getAgentAction('a1')) as ActionView
    expect('errorDetail' in agency).toBe(false)
  })

  describe('team actions', () => {
    beforeEach(() => {
      db.agentProposal.push(action({ id: 'own', createdAt: at(60) }))
      db.agentProposal.push(action({ id: 'tOpen', access: 'TEAM' }))
      db.agentProposal.push(action({ id: 'tDone', access: 'TEAM', status: 'DONE' }))
      db.agentProposal.push(action({ id: 'tStuck', access: 'TEAM', status: 'RUNNING', startedAt: at(20) }))
    })

    it('an agency user gets "Not found." for one of their own agency, and it is left untouched', async () => {
      const before = structuredClone(db)
      for (const id of ['tOpen', 'tDone', 'tStuck']) expect(await getAgentAction(id)).toEqual({ error: 'Not found.' })
      expect(((await listClientActions('cA')) as ActionView[]).map((a) => a.id)).toEqual(['own'])
      expect(db).toEqual(before)
    })

    it("a stuck team action in an agency chat is left alone when an agency user opens the chat or a card", async () => {
      db.agentProposal.push(action({ id: 'ownStuck', status: 'RUNNING', startedAt: at(20) }))
      const status = (id: string) => db.agentProposal.find((p) => p.id === id)!.status
      await getAgentAction('ownStuck')
      expect([status('ownStuck'), status('tStuck')]).toEqual(['FAILED', 'RUNNING'])
      await view('A', 'chatA')
      expect(status('tStuck')).toBe('RUNNING')
      await view('A', 'chatA', true)
      expect(status('tStuck')).toBe('FAILED')
    })

    it('agency B gets "Not found." for them', async () => {
      portalAuth.mockResolvedValue(staffB)
      for (const id of ['own', 'tOpen']) expect(await getAgentAction(id)).toEqual({ error: 'Not found.' })
    })

    it('the level comes from the viewer: input cannot set it', async () => {
      const loose = getAgentAction as (id: unknown, extra?: unknown) => Promise<unknown>
      expect(await loose('tOpen', { team: true, access: 'TEAM' })).toEqual({ error: 'Not found.' })
      expect(await loose({ not: 'x' })).toEqual({ error: 'Not found.' })
    })

    it('newer team actions don\'t push the agency\'s own off its lists', async () => {
      db.agentProposal.push(action({ id: 'ownDone', status: 'DONE', createdAt: at(90) }))
      for (let i = 0; i < 110; i++) db.agentProposal.push(action({ id: `t${i}`, access: 'TEAM' }), action({ id: `td${i}`, access: 'TEAM', status: 'DONE' }))
      expect(((await listClientActions('cA')) as ActionView[]).map((a) => a.id)).toEqual(['own', 'ownDone'])
    })

    it('every team viewer gets both levels, a MEMBER included', async () => {
      portalAuth.mockResolvedValue(memberInA)
      expect(((await listClientActions('cA')) as ActionView[]).map((a) => a.id).sort()).toEqual(['own', 'tDone', 'tOpen', 'tStuck'])
      expect(await getAgentAction('tStuck')).toMatchObject({ id: 'tStuck', status: 'FAILED', error: STALE_ACTION_ERROR })
    })

    it('a team profile update doesn\'t date the agency\'s own card', async () => {
      const profile = (over: Row) =>
        action({ actionKind: 'gbp_profile_update', payload: { reason: 'r', description: 'New', current: { locationTitle: 'Acme', before: { description: 'Old' } } }, ...over })
      db.agentProposal.push(profile({ id: 'ownProfile' }), profile({ id: 'teamProfile', access: 'TEAM', status: 'DONE', finishedAt: at(60) }))
      expect(((await getAgentAction('ownProfile')) as ActionView).lastProfileUpdateAt).toBeNull()
      portalAuth.mockResolvedValue(memberInA)
      expect(((await getAgentAction('ownProfile')) as ActionView).lastProfileUpdateAt).toBe(at(60).toISOString())
    })
  })

  it("listClientActions refuses another agency's client and a signed-out viewer", async () => {
    db.agentProposal.push(action({ id: 'a1' }))
    portalAuth.mockResolvedValue(staffB)
    expect(await listClientActions('cA')).toEqual({ error: 'Not found.' })
    portalAuth.mockResolvedValue(null)
    expect(await listClientActions('cA')).toEqual({ error: 'Please sign in again.' })
    expect(await getAgentAction('a1')).toEqual({ error: 'Please sign in again.' })
  })
})
