/**
 * @jest-environment node
 */
// The social post executor (W3 Task 9): posts through the client's own connected channels, now or
// scheduled, optionally with an image saved to the client's Drive. social-posts.ts, featureBlockFor and
// outbound.ts run for real over the in-memory tool db; the connectors, the Drive save and the run-file
// read are mocked.
import { fakeToolDb } from '@/lib/tool-pages/__tests__/fake-content-db'
import type { TenantDb } from '@/lib/tenant/db'
import type { ActionCtx } from '../executors/types'

type Row = Record<string, unknown>
type Tables = {
  agency: Row[]
  clientAccount: Row[]
  clientSocialPost: Row[]
  clientDataSource: Row[]
  clientDataSourceId: Row[]
  ghlLocation: Row[]
  agentProposal: Row[]
}
let db: ReturnType<typeof fakeToolDb<Tables>>
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  get default() {
    return db.root
  },
}))

/** Which channels each client has connected. */
let connected: Record<string, string[]>
const publish: Record<string, jest.Mock> = { FACEBOOK: jest.fn(), INSTAGRAM: jest.fn(), LINKEDIN: jest.fn() }
const isConnected = jest.fn(async (channel: string, clientAccountId: string) => (connected[clientAccountId] ?? []).includes(channel))
jest.mock('@/lib/blog/channels', () => ({
  getConnector: (channel: string) =>
    publish[channel]
      ? {
          channel,
          isConnected: (clientAccountId: string) => isConnected(channel, clientAccountId),
          publish: (...a: unknown[]) => publish[channel](...a),
        }
      : null,
}))
const listSocialAccounts = jest.fn()
const uploadSocialMedia = jest.fn()
const createSocialPlannerPost = jest.fn()
jest.mock('@/lib/crm/social-planner', () => ({
  ...jest.requireActual('@/lib/crm/social-planner'),
  listSocialAccounts: (...a: unknown[]) => listSocialAccounts(...a),
  uploadSocialMedia: (...a: unknown[]) => uploadSocialMedia(...a),
  createSocialPlannerPost: (...a: unknown[]) => createSocialPlannerPost(...a),
}))
const fetchFullImage = jest.fn()
jest.mock('@/lib/photos/drive', () => ({ fetchFullImage: (...a: unknown[]) => fetchFullImage(...a) }))
const savePostImage = jest.fn()
jest.mock('@/lib/platform/post-images', () => {
  class PostImageError extends Error {
    constructor(message: string) {
      super(message)
      this.name = 'PostImageError'
    }
  }
  return {
    PostImageError,
    POST_IMAGE_TOO_LARGE_MESSAGE: 'That image is too large to post.',
    savePostImage: (...a: unknown[]) => savePostImage(...a),
  }
})
const loadRunFile = jest.fn()
jest.mock('@/lib/agency-agents/run-files', () => ({ loadRunFile: (...a: unknown[]) => loadRunFile(...a) }))
jest.mock('@/lib/tenant/db', () => ({ tenantDb: (agencyId: string) => db.scoped(agencyId) }))

import { PostImageError } from '@/lib/platform/post-images'
import { SocialPlannerAmbiguousError } from '@/lib/crm/social-planner'
import { ALREADY_DISMISSED, approveAction, dismissAction } from '../run'
import { SOCIAL_IMAGE_TOO_LARGE, SOCIAL_OFF, SOCIAL_POST_FAILED, socialPostExecutor } from '../executors/social'
import { ACTION_EXECUTORS } from '../executors'
import { isScheduleNote } from '../executors/types'

const HOUSE = 'agency_magnet'
const CANARY = 'agCanary'
const NOW = new Date('2026-12-10T12:00:00Z')
const PLANNER_SCOPES = 'users.readonly socialplanner/post.write socialplanner/account.readonly medias.write'
const IMG = 'image-20261210-ab12.png'

let t: Tables

function tables(): Tables {
  return {
    agency: [
      { id: HOUSE, name: 'House', kind: 'HOUSE', features: ['tool:content'] },
      { id: CANARY, name: 'Canary', kind: 'WHITE_LABEL', features: ['tool:content'] },
    ],
    clientAccount: [
      { id: 'cH', agencyId: HOUSE, businessName: 'House Client', status: 'ACTIVE' },
      { id: 'cC', agencyId: CANARY, businessName: 'Canary Client', status: 'ACTIVE' },
      { id: 'cL', agencyId: CANARY, businessName: 'Linked Client', status: 'ACTIVE' },
    ],
    clientSocialPost: [],
    agentProposal: [],
    // The canary's client cL is linked to HighLevel location locL; cC and the house client cH are not.
    clientDataSource: [{ id: 'dsC', clientAccountId: 'cL', service: 'GHL' }],
    clientDataSourceId: [{ id: 'idC', dataSourceId: 'dsC', service: 'GHL', externalId: 'locL', active: true, releasedAt: null }],
    ghlLocation: [{ locationId: 'locL', scopes: PLANNER_SCOPES }],
  }
}

type Payload = Record<string, unknown>

function ctxFor(agencyId: string, clientAccountId: string, payload: Payload, targetId: string | null = null, id = 'a1') {
  const proposal = { id, clientAccountId, chatId: 'chat1', messageId: 'm1', agentKey: 'content', targetId }
  const saveTarget = jest.fn(async (target: string) => {
    proposal.targetId = target
  })
  const ctx = {
    db: db.scoped(agencyId) as unknown as TenantDb,
    agencyId,
    userId: 'u1',
    now: NOW,
    proposal,
    payload,
    approval: undefined,
    saveTarget,
  }
  return ctx as unknown as ActionCtx<'social_post'> & { saveTarget: jest.Mock }
}

const posts = () => t.clientSocialPost
const ENV = { ...process.env }

beforeEach(() => {
  jest.clearAllMocks()
  process.env.OUTBOUND_MODE = 'live'
  process.env.AUTH_SECRET = 's'
  process.env.NEXT_PUBLIC_APP_URL = 'https://app.test'
  t = tables()
  db = fakeToolDb(t)
  connected = { cH: ['FACEBOOK', 'LINKEDIN'], cC: ['FACEBOOK', 'INSTAGRAM'] }
  publish.FACEBOOK.mockResolvedValue({ externalId: 'fb1', url: 'https://www.facebook.com/fb1' })
  publish.INSTAGRAM.mockResolvedValue({ externalId: 'ig1' })
  publish.LINKEDIN.mockResolvedValue({ externalId: 'li1' })
  loadRunFile.mockResolvedValue({ kind: 'stored', name: IMG, mimeType: 'image/png', data: Buffer.from('png') })
  listSocialAccounts.mockResolvedValue([
    { id: 'acc-fb', platform: 'facebook', name: 'Page', expired: false },
    { id: 'acc-ig', platform: 'instagram', name: 'IG', expired: false },
  ])
  uploadSocialMedia.mockResolvedValue('https://cdn.test/post.jpg')
  createSocialPlannerPost.mockResolvedValue({ postId: 'hl1' })
  fetchFullImage.mockResolvedValue(Buffer.from([0xff, 0xd8, 0xff]))
  savePostImage.mockResolvedValue({ driveFileId: 'drive1', publicUrl: 'https://drive.google.com/uc?export=view&id=drive1' })
})

afterAll(() => {
  process.env = ENV
})

describe('registry', () => {
  it('registers the social executor', () => {
    expect(ACTION_EXECUTORS.social_post).toBe(socialPostExecutor)
  })
})

describe('preflight', () => {
  it('OUTBOUND_MODE=off refuses, no row, no connector call', async () => {
    process.env.OUTBOUND_MODE = 'off'
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    const ctx = ctxFor(CANARY, 'cC', { text: 'Hello', channels: ['facebook'], scheduledFor: '2026-12-20T09:00:00Z' })
    expect(await socialPostExecutor.preflight(ctx)).toEqual({ error: SOCIAL_OFF })
    warn.mockRestore()
    expect(SOCIAL_OFF).toBe('Posting to social channels is off right now.')
    expect(posts()).toHaveLength(0)
    expect(isConnected).not.toHaveBeenCalled()
    expect(publish.FACEBOOK).not.toHaveBeenCalled()
    expect(savePostImage).not.toHaveBeenCalled()
    expect(ctx.saveTarget).not.toHaveBeenCalled()
  })

  it('OUTBOUND_MODE=test passes only an allowlisted client', async () => {
    process.env.OUTBOUND_MODE = 'test'
    process.env.OUTBOUND_TEST_ALLOWLIST = 'cC'
    expect(await socialPostExecutor.preflight(ctxFor(CANARY, 'cC', { text: 'Hi', channels: ['facebook'] }))).toBeNull()
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await socialPostExecutor.preflight(ctxFor(HOUSE, 'cH', { text: 'Hi', channels: ['facebook'] }))).toEqual({ error: SOCIAL_OFF })
    warn.mockRestore()
    delete process.env.OUTBOUND_TEST_ALLOWLIST
  })

  it('unconnected channel refused with its name', async () => {
    const ctx = ctxFor(HOUSE, 'cH', { text: 'Hi', channels: ['facebook', 'instagram', 'x'], imageFile: IMG })
    expect(await socialPostExecutor.preflight(ctx)).toEqual({
      error: "Instagram isn't connected for this client. Edit the channels or connect it.",
    })
    expect(isConnected).toHaveBeenCalledWith('INSTAGRAM', 'cH')
    expect(posts()).toHaveLength(0)
  })

  it('a channel with no connector here is refused the same way', async () => {
    const ctx = ctxFor(HOUSE, 'cH', { text: 'Hi', channels: ['pinterest'] })
    expect(await socialPostExecutor.preflight(ctx)).toEqual({
      error: "Pinterest isn't connected for this client. Edit the channels or connect it.",
    })
  })
})

describe('execute', () => {
  it('posts now: image to Drive, creates the post, saves the target, publishes', async () => {
    const ctx = ctxFor(CANARY, 'cC', { text: 'Hello', channels: ['facebook', 'instagram'], link: 'https://example.com', imageFile: IMG })
    expect(await socialPostExecutor.execute(ctx)).toEqual({ ok: true, note: 'Posted to Facebook and Instagram.' })
    expect(loadRunFile).toHaveBeenCalledWith(ctx.db, { chatId: 'chat1', messageId: 'm1' }, IMG)
    expect(savePostImage).toHaveBeenCalledWith('cC', { name: IMG, mimeType: 'image/png', data: Buffer.from('png') }, 'Social images', 'a1')
    expect(posts()).toHaveLength(1)
    const row = posts()[0]
    expect(row).toMatchObject({
      clientAccountId: 'cC',
      via: 'PLATFORM',
      source: 'agent',
      channels: ['FACEBOOK', 'INSTAGRAM'],
      imageDriveFileId: 'drive1',
      link: 'https://example.com',
      status: 'PUBLISHED',
      createdById: 'u1',
    })
    expect(ctx.saveTarget).toHaveBeenCalledWith(row.id)
    expect(ctx.saveTarget.mock.invocationCallOrder[0]).toBeLessThan(publish.FACEBOOK.mock.invocationCallOrder[0])
    expect(publish.INSTAGRAM.mock.calls[0][0]).toMatchObject({ clientAccountId: 'cC', text: 'Hello', link: 'https://example.com', title: null })
    expect(publish.INSTAGRAM.mock.calls[0][0].imageUrl).toMatch(/^https:\/\/app\.test\/api\/blog\/public-media\//)
  })

  it('with a schedule: the post waits, the note gives the time', async () => {
    const ctx = ctxFor(CANARY, 'cC', { text: 'Hello', channels: ['facebook'], scheduledFor: '2026-12-20T09:00:00Z' })
    expect(await socialPostExecutor.execute(ctx)).toEqual({ ok: true, note: 'Scheduled for 2026-12-20T09:00:00.000Z.' })
    expect(posts()[0]).toMatchObject({ status: 'SCHEDULED', scheduledFor: new Date('2026-12-20T09:00:00Z') })
    expect(publish.FACEBOOK).not.toHaveBeenCalled()
  })

  it('partial result is FAILED with the outcome text and approve again reuses the post', async () => {
    publish.INSTAGRAM.mockRejectedValueOnce(new Error('(#9004) image could not be fetched'))
    const payload = { text: 'Hello', channels: ['facebook', 'instagram'], imageFile: IMG }
    const first = ctxFor(CANARY, 'cC', payload)
    expect(await socialPostExecutor.execute(first)).toEqual({
      ok: false,
      error: 'Posted to Facebook. Instagram failed.',
      detail: 'Instagram: (#9004) image could not be fetched',
    })
    const postId = posts()[0].id as string
    expect(first.saveTarget).toHaveBeenCalledWith(postId)
    expect(posts()[0].status).toBe('PARTIAL')
    // An edit is refused now: part of it already went out (D11).
    expect(await socialPostExecutor.hasPublishedParts!(first.db, postId)).toBe(true)

    // Approve again: the engine kept targetId; nothing new is made and Facebook isn't posted twice.
    const second = ctxFor(CANARY, 'cC', payload, postId)
    expect(await socialPostExecutor.preflight(second)).toBeNull()
    expect(await socialPostExecutor.execute(second)).toEqual({ ok: true, note: 'Posted to Facebook and Instagram.' })
    expect(posts()).toHaveLength(1)
    expect(second.saveTarget).not.toHaveBeenCalled()
    expect(savePostImage).toHaveBeenCalledTimes(1)
    expect(publish.FACEBOOK).toHaveBeenCalledTimes(1)
    expect(publish.INSTAGRAM).toHaveBeenCalledTimes(2)
    expect(posts()[0].status).toBe('PUBLISHED')
  })

  it("approve again checks only the channels still to post (a channel that posted and then disconnected doesn't block)", async () => {
    publish.INSTAGRAM.mockRejectedValueOnce(new Error('down'))
    const payload = { text: 'Hello', channels: ['facebook', 'instagram'], imageFile: IMG }
    await socialPostExecutor.execute(ctxFor(CANARY, 'cC', payload))
    connected.cC = ['INSTAGRAM']
    isConnected.mockClear()
    expect(await socialPostExecutor.preflight(ctxFor(CANARY, 'cC', payload, posts()[0].id as string))).toBeNull()
    expect(isConnected).toHaveBeenCalledTimes(1)
    expect(isConnected).toHaveBeenCalledWith('INSTAGRAM', 'cC')
  })

  it('every channel failing is FAILED with nothing published, so an edit may discard it', async () => {
    publish.FACEBOOK.mockRejectedValueOnce(new Error('Reconnect Facebook'))
    const ctx = ctxFor(CANARY, 'cC', { text: 'Hello', channels: ['facebook'] })
    expect(await socialPostExecutor.execute(ctx)).toEqual({ ok: false, error: 'Facebook failed.', detail: 'Facebook: Reconnect Facebook' })
    const postId = posts()[0].id as string
    expect(await socialPostExecutor.hasPublishedParts!(ctx.db, postId)).toBe(false)
    await socialPostExecutor.discardTarget!({ ...ctx, targetId: postId })
    expect(posts()[0].status).toBe('CANCELLED')
  })

  it('two agencies', async () => {
    const house = ctxFor(HOUSE, 'cH', { text: 'House news', channels: ['facebook', 'linkedin'] }, null, 'aH')
    const canary = ctxFor(CANARY, 'cC', { text: 'Canary news', channels: ['facebook'] }, null, 'aC')
    expect(await socialPostExecutor.preflight(house)).toBeNull()
    expect(await socialPostExecutor.preflight(canary)).toBeNull()
    expect((await socialPostExecutor.execute(house)).ok).toBe(true)
    expect((await socialPostExecutor.execute(canary)).ok).toBe(true)
    // Each posts on its own client's connections.
    expect(publish.FACEBOOK).toHaveBeenCalledWith(expect.objectContaining({ clientAccountId: 'cH', text: 'House news' }))
    expect(publish.FACEBOOK).toHaveBeenCalledWith(expect.objectContaining({ clientAccountId: 'cC', text: 'Canary news' }))
    expect(publish.LINKEDIN).toHaveBeenCalledWith(expect.objectContaining({ clientAccountId: 'cH' }))
    expect(posts().map((p) => p.clientAccountId).sort()).toEqual(['cC', 'cH'])
  })

  it("agency B's db can't publish agency A's post", async () => {
    t.clientSocialPost.push({ id: 'pA', clientAccountId: 'cH', via: 'PLATFORM', text: 'x', link: null, channels: ['FACEBOOK'], imageDriveFileId: null, scheduledFor: null, status: 'QUEUED', results: [] })
    db = fakeToolDb(t)
    const ctx = ctxFor(CANARY, 'cC', { text: 'x', channels: ['facebook'] }, 'pA')
    expect(await socialPostExecutor.execute(ctx)).toEqual({ ok: false, error: SOCIAL_POST_FAILED, detail: 'Not found' })
    expect(await socialPostExecutor.isCancellable!(ctx.db, 'pA')).toBe(false)
    expect(await socialPostExecutor.hasPublishedParts!(ctx.db, 'pA')).toBe(false)
    expect(await socialPostExecutor.cancelScheduled!({ ...ctx, targetId: 'pA' })).toMatchObject({ ok: false })
    await expect(socialPostExecutor.discardTarget!({ ...ctx, targetId: 'pA' })).resolves.toBeUndefined()
    expect(publish.FACEBOOK).not.toHaveBeenCalled()
    expect(t.clientSocialPost.find((p) => p.id === 'pA')!.status).toBe('QUEUED')
  })

  it('a missing or large run image fails before anything is made', async () => {
    loadRunFile.mockResolvedValueOnce(null)
    const ctx = ctxFor(CANARY, 'cC', { text: 'Hi', channels: ['instagram'], imageFile: 'gone.png' })
    expect(await socialPostExecutor.execute(ctx)).toEqual({ ok: false, error: "The image gone.png wasn't saved from the run." })
    loadRunFile.mockResolvedValueOnce({ kind: 'large', name: 'big.png', size: 50_000_000, sha256: 'a'.repeat(64), expiresAt: NOW })
    expect(await socialPostExecutor.execute(ctxFor(CANARY, 'cC', { text: 'Hi', channels: ['instagram'], imageFile: 'big.png' }))).toEqual({
      ok: false,
      error: SOCIAL_IMAGE_TOO_LARGE,
    })
    expect(savePostImage).not.toHaveBeenCalled()
    expect(posts()).toHaveLength(0)
  })

  it('an image refusal reaches staff as its text; a Drive failure is the generic failure', async () => {
    savePostImage.mockRejectedValueOnce(new PostImageError('Only PNG, JPEG or WebP images can be posted.'))
    expect(await socialPostExecutor.execute(ctxFor(CANARY, 'cC', { text: 'Hi', channels: ['instagram'], imageFile: IMG }))).toEqual({
      ok: false,
      error: 'Only PNG, JPEG or WebP images can be posted.',
    })
    savePostImage.mockRejectedValueOnce(new Error('drive 500'))
    expect(await socialPostExecutor.execute(ctxFor(CANARY, 'cC', { text: 'Hi', channels: ['instagram'], imageFile: IMG }))).toEqual({
      ok: false,
      error: SOCIAL_POST_FAILED,
      detail: 'Error: drive 500',
    })
    expect(posts()).toHaveLength(0)
  })
})

describe('cancel and discard', () => {
  it('isCancellable is true only for a SCHEDULED platform post; cancelScheduled cancels it', async () => {
    const ctx = ctxFor(CANARY, 'cC', { text: 'Hello', channels: ['facebook'], scheduledFor: '2026-12-20T09:00:00Z' })
    await socialPostExecutor.execute(ctx)
    const postId = posts()[0].id as string
    expect(await socialPostExecutor.isCancellable!(ctx.db, postId)).toBe(true)
    expect(await socialPostExecutor.cancelScheduled!({ ...ctx, targetId: postId })).toEqual({ ok: true })
    expect(posts()[0].status).toBe('CANCELLED')
    expect(await socialPostExecutor.isCancellable!(ctx.db, postId)).toBe(false)
    expect(await socialPostExecutor.cancelScheduled!({ ...ctx, targetId: postId })).toEqual({
      ok: false,
      error: "There's no schedule to cancel.",
      detail: 'Already handled',
    })
  })

  it("discardTarget on a published post keeps it, so the engine never clears its target", async () => {
    const ctx = ctxFor(CANARY, 'cC', { text: 'Hello', channels: ['facebook'] })
    await socialPostExecutor.execute(ctx)
    const postId = posts()[0].id as string
    await expect(socialPostExecutor.discardTarget!({ ...ctx, targetId: postId })).resolves.toBe('kept')
    expect(posts()[0].status).toBe('PUBLISHED')
  })

  it('a platform post stuck PUBLISHING: approve again says check the channels, and discard keeps it', async () => {
    // A crash mid-post (or a failed save after a channel took it) leaves the post PUBLISHING for good.
    t.clientSocialPost.push({
      id: 'pStuck',
      clientAccountId: 'cC',
      via: 'PLATFORM',
      text: 'Hello',
      link: null,
      channels: ['FACEBOOK', 'INSTAGRAM'],
      imageDriveFileId: null,
      scheduledFor: null,
      status: 'PUBLISHING',
      results: [{ channel: 'FACEBOOK', status: 'PUBLISHED', externalId: 'fb1' }],
      error: null,
    })
    db = fakeToolDb(t)
    const ctx = ctxFor(CANARY, 'cC', { text: 'Hello', channels: ['facebook', 'instagram'] }, 'pStuck')
    expect(await socialPostExecutor.execute(ctx)).toEqual({
      ok: false,
      error: 'Some channels may have posted. Check them before asking again.',
      detail: 'post PUBLISHING',
    })
    expect(publish.FACEBOOK).not.toHaveBeenCalled()
    expect(publish.INSTAGRAM).not.toHaveBeenCalled()
    await expect(socialPostExecutor.discardTarget!({ ...ctx, targetId: 'pStuck' })).resolves.toBe('kept')
    expect(posts().find((p) => p.id === 'pStuck')!.status).toBe('PUBLISHING')
  })

  it('the target is saved before anything is sent, so a run whose claim is gone posts nothing', async () => {
    const ctx = ctxFor(CANARY, 'cC', { text: 'Hello', channels: ['facebook'] })
    ctx.saveTarget.mockRejectedValueOnce(new Error('claim lost'))
    await expect(socialPostExecutor.execute(ctx)).rejects.toThrow('claim lost')
    expect(publish.FACEBOOK).not.toHaveBeenCalled()
    expect(posts()[0].status).toBe('QUEUED')
  })
})

describe('dismissing a failed post', () => {
  const payload = { text: 'Hello', channels: ['facebook', 'instagram'], imageFile: IMG }
  async function failedAction() {
    const ctx = ctxFor(CANARY, 'cC', payload)
    expect((await socialPostExecutor.execute(ctx)).ok).toBe(false)
    t.agentProposal.push({
      id: 'a1', clientAccountId: 'cC', chatId: 'chat1', messageId: 'm1', agentKey: 'content', kind: 'ACTION', actionKind: 'social_post',
      payload, status: 'FAILED', version: 0, targetId: posts()[0].id, approval: null,
    })
    return t.agentProposal[0]
  }

  it('partly sent: the post stays PARTIAL and linked, and the action can not be approved again', async () => {
    publish.INSTAGRAM.mockRejectedValueOnce(new Error('down'))
    const row = await failedAction()
    expect(await dismissAction(CANARY, 'a1', 'u1')).toEqual({ ok: true })
    expect(posts()[0].status).toBe('PARTIAL')
    expect(row).toMatchObject({ status: 'DISMISSED', targetId: posts()[0].id })
    expect(await approveAction(CANARY, 'a1', 'u1', 0)).toMatchObject({ ok: false, error: ALREADY_DISMISSED })
    expect(publish.INSTAGRAM).toHaveBeenCalledTimes(1)
  })

  it('nothing sent: the post is still cancelled and unlinked', async () => {
    publish.FACEBOOK.mockRejectedValueOnce(new Error('down'))
    publish.INSTAGRAM.mockRejectedValueOnce(new Error('down'))
    const row = await failedAction()
    expect(await dismissAction(CANARY, 'a1', 'u1')).toEqual({ ok: true })
    expect(posts()[0].status).toBe('CANCELLED')
    expect(row).toMatchObject({ status: 'DISMISSED', targetId: null })
  })
})

describe('live', () => {
  it('isScheduleNote knows the note of a scheduled post on both routes, and no other', async () => {
    const note = async (clientId: string, scheduledFor?: string) => {
      const res = await socialPostExecutor.execute(ctxFor(CANARY, clientId, { text: 'Hi', channels: ['facebook'], scheduledFor }))
      return res.ok ? (res.note ?? null) : null
    }
    const later = FUTURE.toISOString()
    expect([await note('cC', later), await note('cL', later), await note('cC'), await note('cL'), null].map(isScheduleNote)).toEqual([true, true, false, false, false])
  })

  const FUTURE = new Date('2026-12-20T09:00:00Z')
  const ok = (channel: string) => ({ channel, status: 'PUBLISHED' })
  const bad = (channel: string) => ({ channel, status: 'FAILED', error: 'raw' })
  const seed = (id: string, over: Row) => {
    t.clientSocialPost.push({ id, clientAccountId: 'cC', via: 'PLATFORM', channels: ['FACEBOOK', 'GBP'], scheduledFor: null, status: 'PUBLISHED', results: [], imageDriveFileId: null, ...over })
  }
  const held = async (agencyId = CANARY) =>
    Object.fromEntries(await socialPostExecutor.live!.holds!(db.scoped(agencyId) as unknown as TenantDb, posts().map((p) => p.id as string), NOW))

  it('at: now when it went out, the scheduled time when it waits, null without a post', async () => {
    seed('out', {})
    seed('waits', { status: 'SCHEDULED', scheduledFor: FUTURE })
    seed('wasDue', { scheduledFor: new Date('2026-12-01T09:00:00Z') })
    const at = (id: string | null) => socialPostExecutor.live!.at(ctxFor(CANARY, 'cC', {}, id), id)
    expect([await at('out'), await at('waits'), await at('wasDue'), await at('gone'), await at(null)]).toEqual([NOW, FUTURE, NOW, null, null])
  })

  it('holds: PLATFORM when PUBLISHED, PARTIAL, or PUBLISHING with a channel already out; with the channels that went out', async () => {
    for (const status of ['QUEUED', 'SCHEDULED', 'FAILED', 'CANCELLED']) seed(status, { status, results: [ok('FACEBOOK')] })
    seed('PUBLISHED', { results: [ok('FACEBOOK'), ok('GBP')] })
    seed('PARTIAL', { status: 'PARTIAL', imageDriveFileId: 'drive1', results: [bad('FACEBOOK'), ok('GBP')] })
    seed('retry', { status: 'PUBLISHING', results: [ok('FACEBOOK'), bad('GBP')] })
    seed('firstTry', { status: 'PUBLISHING', results: [bad('FACEBOOK')] })
    expect(await held()).toEqual({ 
      PUBLISHED: { channels: ['facebook', 'gbp'], via: 'PLATFORM', runImage: false },
      PARTIAL: { channels: ['gbp'], via: 'PLATFORM', runImage: true },
      retry: { channels: ['facebook'], via: 'PLATFORM', runImage: false },
    })
  })

  it('holds: HIGHLEVEL when SCHEDULED or PUBLISHED, nothing else', async () => {
    for (const status of ['QUEUED', 'SCHEDULED', 'PUBLISHING', 'PUBLISHED', 'PARTIAL', 'FAILED', 'CANCELLED']) {
      seed(status, { via: 'HIGHLEVEL', status, results: [ok('FACEBOOK'), ok('GBP')] })
    }
    const out = { channels: ['facebook', 'gbp'], via: 'HIGHLEVEL', runImage: false }
    expect(await held()).toEqual({ SCHEDULED: out, PUBLISHED: out })
  })

  it("holds: never before the post's own time, nor for another agency", async () => {
    seed('early', { via: 'HIGHLEVEL', status: 'SCHEDULED', scheduledFor: FUTURE, results: [ok('FACEBOOK')] })
    seed('due', { via: 'HIGHLEVEL', status: 'SCHEDULED', scheduledFor: NOW, results: [ok('FACEBOOK')] })
    expect(Object.keys(await held())).toEqual(['due'])
    expect(await held(HOUSE)).toEqual({})
  })
})

describe('HighLevel route', () => {
  const payload = { text: 'Hello', channels: ['facebook', 'instagram'], link: 'https://example.com', scheduledFor: undefined as string | undefined }

  it('preflight passes for a connected client and checks the HighLevel accounts', async () => {
    expect(await socialPostExecutor.preflight(ctxFor(CANARY, 'cL', payload))).toBeNull()
    expect(listSocialAccounts).toHaveBeenCalledWith('locL')
    expect(isConnected).not.toHaveBeenCalled()
  })

  it('a channel with no HighLevel account is refused with its name', async () => {
    const ctx = ctxFor(CANARY, 'cL', { text: 'Hi', channels: ['facebook', 'linkedin'] })
    expect(await socialPostExecutor.preflight(ctx)).toEqual({
      error: "LinkedIn isn't connected in HighLevel for this client. Edit the channels or connect it.",
    })
    expect(posts()).toHaveLength(0)
  })

  it('HighLevel linked without scopes fails with Reconnect, no fallback to channels', async () => {
    t.ghlLocation[0].scopes = 'users.readonly contacts.readonly'
    connected.cL = ['FACEBOOK', 'INSTAGRAM'] // the platform's own channels are connected, and must not be used
    const ctx = ctxFor(CANARY, 'cL', payload)
    expect(await socialPostExecutor.preflight(ctx)).toEqual({ error: 'Reconnect HighLevel for this client to allow social posts.' })
    expect(posts()).toHaveLength(0)
    expect(isConnected).not.toHaveBeenCalled()
    expect(publish.FACEBOOK).not.toHaveBeenCalled()
    expect(publish.INSTAGRAM).not.toHaveBeenCalled()
    expect(listSocialAccounts).not.toHaveBeenCalled()
    expect(createSocialPlannerPost).not.toHaveBeenCalled()
  })

  it('HighLevel route under off refuses', async () => {
    process.env.OUTBOUND_MODE = 'off'
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    const ctx = ctxFor(CANARY, 'cL', payload)
    expect(await socialPostExecutor.preflight(ctx)).toEqual({ error: SOCIAL_OFF })
    warn.mockRestore()
    expect(listSocialAccounts).not.toHaveBeenCalled()
    expect(createSocialPlannerPost).not.toHaveBeenCalled()
    expect(posts()).toHaveLength(0)
  })

  it('posts now through HighLevel once, even when approved twice', async () => {
    const ctx = ctxFor(CANARY, 'cL', payload)
    expect(await socialPostExecutor.execute(ctx)).toEqual({ ok: true, note: 'Sent to HighLevel Social Planner.' })
    expect(posts()[0]).toMatchObject({ via: 'HIGHLEVEL', status: 'PUBLISHED', channels: ['FACEBOOK', 'INSTAGRAM'] })
    expect(createSocialPlannerPost).toHaveBeenCalledTimes(1)
    expect(publish.FACEBOOK).not.toHaveBeenCalled()
    expect(await socialPostExecutor.hasPublishedParts!(ctx.db, posts()[0].id as string)).toBe(true)
    // Approve again (the engine kept the target): preflight and execute make no second post, even if the scopes lapsed.
    t.ghlLocation[0].scopes = 'users.readonly'
    const again = ctxFor(CANARY, 'cL', payload, posts()[0].id as string)
    expect(await socialPostExecutor.preflight(again)).toBeNull()
    expect(await socialPostExecutor.execute(again)).toEqual({ ok: true, note: 'Sent to HighLevel Social Planner.' })
    expect(createSocialPlannerPost).toHaveBeenCalledTimes(1)
    expect(posts()).toHaveLength(1)
  })

  it('an unclear HighLevel create stays PUBLISHING: approve again repeats the text, discard keeps it', async () => {
    createSocialPlannerPost.mockRejectedValueOnce(new SocialPlannerAmbiguousError('timed out'))
    const ctx = ctxFor(CANARY, 'cL', payload)
    const unclear = "HighLevel may have received this post. Check the client's Social Planner before asking again."
    expect(await socialPostExecutor.execute(ctx)).toEqual({ ok: false, error: unclear, detail: 'timed out' })
    const postId = posts()[0].id as string
    expect(posts()[0]).toMatchObject({ via: 'HIGHLEVEL', status: 'PUBLISHING' })
    expect(await socialPostExecutor.execute(ctxFor(CANARY, 'cL', payload, postId))).toMatchObject({ ok: false, error: unclear })
    // Dismiss (and edit) used to die here with "try again" forever: the post is kept, not cancelled.
    await expect(socialPostExecutor.discardTarget!({ ...ctx, targetId: postId })).resolves.toBe('kept')
    expect(posts()[0].status).toBe('PUBLISHING')
    expect(createSocialPlannerPost).toHaveBeenCalledTimes(1)
  })

  it('a schedule is HighLevel schedule, and the card can not cancel it', async () => {
    const ctx = ctxFor(CANARY, 'cL', { ...payload, scheduledFor: '2026-12-20T09:00:00Z' })
    expect(await socialPostExecutor.execute(ctx)).toEqual({ ok: true, note: 'Scheduled in HighLevel Social Planner for 2026-12-20T09:00:00.000Z.' })
    expect(posts()[0]).toMatchObject({ via: 'HIGHLEVEL', status: 'SCHEDULED' })
    expect(createSocialPlannerPost.mock.calls[0][1]).toMatchObject({ scheduleDate: new Date('2026-12-20T09:00:00Z') })
    expect(await socialPostExecutor.isCancellable!(ctx.db, posts()[0].id as string)).toBe(false)
  })

  it('two agencies: a HighLevel client goes HIGHLEVEL, a client without goes PLATFORM', async () => {
    const linked = ctxFor(CANARY, 'cL', { text: 'Linked news', channels: ['facebook'] }, null, 'aL')
    const plain = ctxFor(HOUSE, 'cH', { text: 'House news', channels: ['facebook'] }, null, 'aH')
    expect(await socialPostExecutor.preflight(linked)).toBeNull()
    expect(await socialPostExecutor.preflight(plain)).toBeNull()
    expect((await socialPostExecutor.execute(linked)).ok).toBe(true)
    expect((await socialPostExecutor.execute(plain)).ok).toBe(true)
    expect(posts().find((p) => p.clientAccountId === 'cL')).toMatchObject({ via: 'HIGHLEVEL' })
    expect(posts().find((p) => p.clientAccountId === 'cH')).toMatchObject({ via: 'PLATFORM' })
    expect(createSocialPlannerPost).toHaveBeenCalledTimes(1)
    expect(publish.FACEBOOK).toHaveBeenCalledTimes(1)
    expect(publish.FACEBOOK).toHaveBeenCalledWith(expect.objectContaining({ clientAccountId: 'cH' }))
  })

  it("agency B can't resolve agency A's HighLevel client", async () => {
    // The house agency posting for the canary's linked client sees no client and no HighLevel link.
    const ctx = ctxFor(HOUSE, 'cL', { text: 'x', channels: ['facebook'] })
    connected.cL = []
    expect(await socialPostExecutor.preflight(ctx)).toEqual({ error: "Facebook isn't connected for this client. Edit the channels or connect it." })
    expect(listSocialAccounts).not.toHaveBeenCalled()
  })
})
