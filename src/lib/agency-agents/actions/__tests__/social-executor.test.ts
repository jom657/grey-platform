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
type Tables = { agency: Row[]; clientAccount: Row[]; clientSocialPost: Row[] }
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

import { PostImageError } from '@/lib/platform/post-images'
import { SOCIAL_IMAGE_TOO_LARGE, SOCIAL_OFF, SOCIAL_POST_FAILED, socialPostExecutor } from '../executors/social'
import { ACTION_EXECUTORS } from '../executors'

const HOUSE = 'agency_magnet'
const CANARY = 'agCanary'
const NOW = new Date('2026-12-10T12:00:00Z')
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
    ],
    clientSocialPost: [],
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

  it('discardTarget on a published post throws, so the engine never clears its target', async () => {
    const ctx = ctxFor(CANARY, 'cC', { text: 'Hello', channels: ['facebook'] })
    await socialPostExecutor.execute(ctx)
    const postId = posts()[0].id as string
    await expect(socialPostExecutor.discardTarget!({ ...ctx, targetId: postId })).rejects.toThrow()
    expect(posts()[0].status).toBe('PUBLISHED')
  })
})
