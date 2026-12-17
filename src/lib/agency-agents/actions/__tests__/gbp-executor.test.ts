/**
 * @jest-environment node
 */
// The Business Profile executors (W3 Task 8): post (now or scheduled, optionally with an image) and
// review reply. Feature helpers are mocked; outbound.ts and isGbpConfigured are real (their logins
// are mocked one level down), and the db is the in-memory tenant fake used by the GBP tool page tests.
import { fakeGbpDb, type FakeTables } from '@/lib/tool-pages/__tests__/fake-gbp-db'
import type { TenantDb } from '@/lib/tenant/db'
import type { ActionCtx } from '../executors/types'

const createGbpPostFromPayloadWith = jest.fn()
const approveGbpPostWith = jest.fn()
const discardGbpPostWith = jest.fn()
jest.mock('@/lib/gbp/post-actions', () => ({
  createGbpPostFromPayloadWith: (...a: unknown[]) => createGbpPostFromPayloadWith(...a),
  approveGbpPostWith: (...a: unknown[]) => approveGbpPostWith(...a),
  discardGbpPostWith: (...a: unknown[]) => discardGbpPostWith(...a),
}))
const postGbpReplyWith = jest.fn()
jest.mock('@/lib/gbp/reply-actions', () => ({ postGbpReplyWith: (...a: unknown[]) => postGbpReplyWith(...a) }))
const createLocalPost = jest.fn()
const replyToReview = jest.fn()
jest.mock('@/lib/gbp/api', () => ({
  createLocalPost: (...a: unknown[]) => createLocalPost(...a),
  replyToReview: (...a: unknown[]) => replyToReview(...a),
}))
const getClientGbpLocationNames = jest.fn()
jest.mock('@/lib/gbp/linkage', () => ({ getClientGbpLocationNames: (...a: unknown[]) => getClientGbpLocationNames(...a) }))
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

// isGbpConfigured runs for real: GBP sign-in is set up, and each client's login resolves (or not).
const checkClientLogin = jest.fn()
jest.mock('@/lib/agencies/google-oauth', () => ({ googleClientFor: () => ({ id: 'client-id', secret: 'client-secret' }) }))
jest.mock('@/lib/agencies/sign-in-links', () => ({ hasWorkingGoogle: jest.fn() }))
jest.mock('@/lib/platform/client-login', () => ({ checkClientLogin: (...a: unknown[]) => checkClientLogin(...a) }))
jest.mock('@/lib/platform/data-source-ids', () => ({ ownerOfExternalId: jest.fn() }))

import { PostImageError } from '@/lib/platform/post-images'
import {
  GBP_CONNECT,
  GBP_NO_LOCATION,
  GBP_POST_FAILED,
  GBP_POST_OFF,
  GBP_REPLY_FAILED,
  GBP_REPLY_OFF,
  IMAGE_TOO_LARGE,
  GBP_LOCATION_GONE,
  REVIEW_HAS_REPLY,
  REVIEW_UNAVAILABLE,
  gbpPostExecutor,
  gbpReviewReplyExecutor,
} from '../executors/gbp'
import { ACTION_EXECUTORS } from '../executors'
import { isScheduleNote } from '../executors/types'

const HOUSE = 'agency_magnet'
const CANARY = 'agCanary'
const OTHER = 'agOther'
const LOC_H = 'accounts/1/locations/10'
const LOC_C = 'accounts/2/locations/20'
const NOW = new Date('2026-12-10T12:00:00Z')

let db: ReturnType<typeof fakeGbpDb>
let t: FakeTables

function tables(): FakeTables {
  return {
    agency: [
      { id: HOUSE, name: 'House', kind: 'HOUSE', features: ['tool:gbp'] },
      { id: CANARY, name: 'Canary A', kind: 'WHITE_LABEL', features: ['tool:gbp'] },
      { id: OTHER, name: 'Canary B', kind: 'WHITE_LABEL', features: ['tool:gbp'] },
    ],
    clientAccount: [
      { id: 'cH', agencyId: HOUSE, businessName: 'House Client', status: 'ACTIVE' },
      { id: 'cC', agencyId: CANARY, businessName: 'Grey Client', status: 'ACTIVE' },
      { id: 'cN', agencyId: CANARY, businessName: 'No Login Client', status: 'ACTIVE' },
      { id: 'cB', agencyId: OTHER, businessName: 'Other Client', status: 'ACTIVE' },
    ],
    gbpPost: [],
    gbpReviewRecord: [
      { id: 'rec1', reviewId: 'rev1', clientAccountId: 'cC', locationName: LOC_C, replyState: 'NONE', ownerReplyComment: null },
      { id: 'rec2', reviewId: 'rev2', clientAccountId: 'cC', locationName: LOC_C, replyState: 'POSTED', ownerReplyComment: 'Thanks!' },
      { id: 'rec3', reviewId: 'rev3', clientAccountId: 'cC', locationName: LOC_C, replyState: 'NONE', ownerReplyComment: 'Replied on Google' },
    ],
    gbpAutomationConfig: [],
    portalRunNow: [],
  }
}

type Payload = Record<string, unknown>

function ctxFor(agencyId: string, clientAccountId: string, payload: Payload, targetId: string | null = null) {
  const proposal = { id: 'a1', clientAccountId, chatId: 'chat1', messageId: 'm1', agentKey: 'content', targetId }
  const saveTarget = jest.fn(async (id: string) => {
    proposal.targetId = id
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
  return ctx as unknown as ActionCtx<'gbp_post'> & ActionCtx<'gbp_review_reply'> & { saveTarget: jest.Mock }
}

const ENV = { ...process.env }

beforeEach(() => {
  jest.clearAllMocks()
  process.env.OUTBOUND_MODE = 'live'
  delete process.env.AGENTS
  t = tables()
  db = fakeGbpDb(t)
  checkClientLogin.mockImplementation(async (id: string) =>
    id === 'cH' ? { ok: true, kind: 'AGENCY' } : id === 'cC' || id === 'cB' ? { ok: true, kind: 'GREY' } : { ok: false, code: 'missing' },
  )
  getClientGbpLocationNames.mockImplementation(async (id: string) => (id === 'cH' ? [LOC_H] : [LOC_C]))
  createGbpPostFromPayloadWith.mockResolvedValue({ ok: true, postId: 'p1' })
  approveGbpPostWith.mockResolvedValue({ ok: true })
})

afterAll(() => {
  process.env = ENV
})

/** The post the mocked approve would have left behind. */
function seedPost(id: string, clientAccountId: string, status: string, scheduledFor: Date | null = null) {
  t.gbpPost = t.gbpPost.filter((p) => p.id !== id)
  t.gbpPost.push({ id, clientAccountId, status, scheduledFor })
}

describe('registry', () => {
  it('registers both executors', () => {
    expect(ACTION_EXECUTORS.gbp_post).toBe(gbpPostExecutor)
    expect(ACTION_EXECUTORS.gbp_review_reply).toBe(gbpReviewReplyExecutor)
  })
})

describe('gbp_post preflight', () => {
  it('OUTBOUND_MODE=off refuses before creating anything', async () => {
    process.env.OUTBOUND_MODE = 'off'
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    const ctx = ctxFor(CANARY, 'cC', { body: 'Hello', imageFile: 'image-20261210-ab12.png' })
    expect(await gbpPostExecutor.preflight(ctx)).toEqual({ error: GBP_POST_OFF })
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
    expect(createGbpPostFromPayloadWith).not.toHaveBeenCalled()
    expect(createLocalPost).not.toHaveBeenCalled()
    expect(loadRunFile).not.toHaveBeenCalled()
    expect(savePostImage).not.toHaveBeenCalled()
    expect(ctx.saveTarget).not.toHaveBeenCalled()
  })

  it('OUTBOUND_MODE=test passes only an allowlisted location', async () => {
    process.env.OUTBOUND_MODE = 'test'
    process.env.OUTBOUND_TEST_ALLOWLIST = LOC_C
    expect(await gbpPostExecutor.preflight(ctxFor(CANARY, 'cC', { body: 'Hello' }))).toBeNull()
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await gbpPostExecutor.preflight(ctxFor(HOUSE, 'cH', { body: 'Hello' }))).toEqual({ error: GBP_POST_OFF })
    warn.mockRestore()
    delete process.env.OUTBOUND_TEST_ALLOWLIST
  })

  it("two agencies: the house agency's own login and a canary on grey pass; a canary with no login is refused", async () => {
    expect(await gbpPostExecutor.preflight(ctxFor(HOUSE, 'cH', { body: 'Hello' }))).toBeNull()
    expect(await gbpPostExecutor.preflight(ctxFor(CANARY, 'cC', { body: 'Hello' }))).toBeNull()
    expect(await gbpPostExecutor.preflight(ctxFor(CANARY, 'cN', { body: 'Hello' }))).toEqual({ error: GBP_CONNECT })
    expect(checkClientLogin).toHaveBeenCalledWith('cH', 'GOOGLE_GBP')
    expect(checkClientLogin).toHaveBeenCalledWith('cC', 'GOOGLE_GBP')
    expect(checkClientLogin).toHaveBeenCalledWith('cN', 'GOOGLE_GBP')
  })

  it('no linked location is refused', async () => {
    getClientGbpLocationNames.mockResolvedValue([])
    expect(await gbpPostExecutor.preflight(ctxFor(CANARY, 'cC', { body: 'Hello' }))).toEqual({ error: GBP_NO_LOCATION })
  })
})

describe('gbp_post execute', () => {
  it('posts now: creates the post, saves the target, approves it', async () => {
    seedPost('p1', 'cC', 'PUBLISHED')
    const ctx = ctxFor(CANARY, 'cC', { body: 'Hello', ctaType: 'BOOK', ctaUrl: 'https://example.com' })
    expect(await gbpPostExecutor.execute(ctx)).toEqual({ ok: true, note: 'Posted to Business Profile.' })
    expect(createGbpPostFromPayloadWith).toHaveBeenCalledWith(ctx.db, 'cC', {
      body: 'Hello',
      ctaType: 'BOOK',
      ctaUrl: 'https://example.com',
      image: null,
      scheduledFor: null,
    })
    expect(ctx.saveTarget).toHaveBeenCalledWith('p1')
    expect(approveGbpPostWith).toHaveBeenCalledWith(ctx.db, 'p1', 'u1')
    expect(createGbpPostFromPayloadWith.mock.invocationCallOrder[0]).toBeLessThan(ctx.saveTarget.mock.invocationCallOrder[0])
    expect(ctx.saveTarget.mock.invocationCallOrder[0]).toBeLessThan(approveGbpPostWith.mock.invocationCallOrder[0])
  })

  it('the target is saved before the publish, so a run whose claim is gone never posts', async () => {
    const ctx = ctxFor(CANARY, 'cC', { body: 'Hello' })
    ctx.saveTarget.mockRejectedValueOnce(new Error('claim lost'))
    await expect(gbpPostExecutor.execute(ctx)).rejects.toThrow('claim lost')
    expect(createGbpPostFromPayloadWith).toHaveBeenCalledTimes(1)
    expect(approveGbpPostWith).not.toHaveBeenCalled()
  })

  it('with a schedule: the note gives the time', async () => {
    const at = '2026-12-20T09:00:00.000Z'
    seedPost('p1', 'cC', 'SCHEDULED', new Date(at))
    const ctx = ctxFor(CANARY, 'cC', { body: 'Hello', scheduledFor: '2026-12-20T09:00:00Z' })
    expect(await gbpPostExecutor.execute(ctx)).toEqual({ ok: true, note: `Scheduled for ${at}.` })
    expect([isScheduleNote(`Scheduled for ${at}.`), isScheduleNote('Posted to Business Profile.')]).toEqual([true, false])
    expect(createGbpPostFromPayloadWith.mock.calls[0][2].scheduledFor).toEqual(new Date(at))
  })

  it('with an image: run file → Drive → post', async () => {
    seedPost('p1', 'cC', 'PUBLISHED')
    const data = Buffer.from('png-bytes')
    loadRunFile.mockResolvedValue({ kind: 'stored', name: 'image-20261210-ab12.png', mimeType: 'image/png', data })
    savePostImage.mockResolvedValue({ driveFileId: 'f1', publicUrl: 'https://drive.google.com/uc?export=view&id=f1' })
    const ctx = ctxFor(CANARY, 'cC', { body: 'Hello', imageFile: 'image-20261210-ab12.png' })
    expect((await gbpPostExecutor.execute(ctx)).ok).toBe(true)
    expect(loadRunFile).toHaveBeenCalledWith(ctx.db, { chatId: 'chat1', messageId: 'm1' }, 'image-20261210-ab12.png')
    // The action id goes in, so the Drive file is this action's own (never shared with another action).
    expect(savePostImage).toHaveBeenCalledWith('cC', { name: 'image-20261210-ab12.png', mimeType: 'image/png', data }, 'Business Profile images', 'a1')
    expect(createGbpPostFromPayloadWith.mock.calls[0][2].image).toEqual({ driveFileId: 'f1', publicUrl: 'https://drive.google.com/uc?export=view&id=f1' })
  })

  it('missing image fails before create', async () => {
    loadRunFile.mockResolvedValue(null)
    const ctx = ctxFor(CANARY, 'cC', { body: 'Hello', imageFile: 'gone.png' })
    expect(await gbpPostExecutor.execute(ctx)).toEqual({ ok: false, error: "The image gone.png wasn't saved from the run." })
    expect(savePostImage).not.toHaveBeenCalled()
    expect(createGbpPostFromPayloadWith).not.toHaveBeenCalled()
    expect(ctx.saveTarget).not.toHaveBeenCalled()
  })

  it('a large run file is refused before create', async () => {
    loadRunFile.mockResolvedValue({ kind: 'large', name: 'big.png', size: 50_000_000, sha256: 'a'.repeat(64), expiresAt: NOW })
    const ctx = ctxFor(CANARY, 'cC', { body: 'Hello', imageFile: 'big.png' })
    expect(await gbpPostExecutor.execute(ctx)).toEqual({ ok: false, error: IMAGE_TOO_LARGE })
    expect(createGbpPostFromPayloadWith).not.toHaveBeenCalled()
  })

  it("an image refusal (gif, no Drive folder) reaches staff as its plain text", async () => {
    loadRunFile.mockResolvedValue({ kind: 'stored', name: 'a.gif', mimeType: 'image/gif', data: Buffer.from('x') })
    savePostImage.mockRejectedValue(new PostImageError('Only PNG, JPEG or WebP images can be posted.'))
    const ctx = ctxFor(CANARY, 'cC', { body: 'Hello', imageFile: 'a.gif' })
    expect(await gbpPostExecutor.execute(ctx)).toEqual({ ok: false, error: 'Only PNG, JPEG or WebP images can be posted.' })
    expect(createGbpPostFromPayloadWith).not.toHaveBeenCalled()
  })

  it('a Drive failure is the generic post failure with the raw text in detail', async () => {
    loadRunFile.mockResolvedValue({ kind: 'stored', name: 'a.png', mimeType: 'image/png', data: Buffer.from('x') })
    savePostImage.mockRejectedValue(new Error('Outbound drive blocked (OUTBOUND_MODE=test): root1'))
    const ctx = ctxFor(CANARY, 'cC', { body: 'Hello', imageFile: 'a.png' })
    expect(await gbpPostExecutor.execute(ctx)).toEqual({
      ok: false,
      error: GBP_POST_FAILED,
      detail: 'Error: Outbound drive blocked (OUTBOUND_MODE=test): root1',
    })
    expect(createGbpPostFromPayloadWith).not.toHaveBeenCalled()
  })

  it('approve again after a Google failure reuses the post', async () => {
    approveGbpPostWith.mockResolvedValueOnce({ ok: false, error: 'GBP POST 500: backend error' })
    const first = ctxFor(CANARY, 'cC', { body: 'Hello' })
    expect(await gbpPostExecutor.execute(first)).toEqual({ ok: false, error: GBP_POST_FAILED, detail: 'GBP POST 500: backend error' })
    expect(first.saveTarget).toHaveBeenCalledWith('p1')

    // The engine kept targetId p1; the second attempt approves it and never creates.
    createGbpPostFromPayloadWith.mockClear()
    seedPost('p1', 'cC', 'PUBLISHED')
    const second = ctxFor(CANARY, 'cC', { body: 'Hello' }, 'p1')
    expect(await gbpPostExecutor.execute(second)).toEqual({ ok: true, note: 'Posted to Business Profile.' })
    expect(createGbpPostFromPayloadWith).not.toHaveBeenCalled()
    expect(second.saveTarget).not.toHaveBeenCalled()
    expect(approveGbpPostWith).toHaveBeenLastCalledWith(second.db, 'p1', 'u1')
  })

  it('Already handled counts as ok only when the post is PUBLISHED or SCHEDULED', async () => {
    approveGbpPostWith.mockResolvedValue({ ok: false, error: 'Already handled' })
    seedPost('pPub', 'cC', 'PUBLISHED')
    seedPost('pSch', 'cC', 'SCHEDULED', new Date('2026-12-20T09:00:00Z'))
    seedPost('pGone', 'cC', 'DISCARDED')
    seedPost('pFail', 'cC', 'FAILED')
    expect(await gbpPostExecutor.execute(ctxFor(CANARY, 'cC', { body: 'x' }, 'pPub'))).toEqual({ ok: true, note: 'Posted to Business Profile.' })
    expect(await gbpPostExecutor.execute(ctxFor(CANARY, 'cC', { body: 'x' }, 'pSch'))).toEqual({
      ok: true,
      note: 'Scheduled for 2026-12-20T09:00:00.000Z.',
    })
    for (const id of ['pGone', 'pFail']) {
      expect(await gbpPostExecutor.execute(ctxFor(CANARY, 'cC', { body: 'x' }, id))).toMatchObject({ ok: false, error: GBP_POST_FAILED })
    }
  })

  it('a create refusal for the location reaches staff; others are the generic failure', async () => {
    createGbpPostFromPayloadWith.mockResolvedValueOnce({ ok: false, error: GBP_NO_LOCATION })
    expect(await gbpPostExecutor.execute(ctxFor(CANARY, 'cC', { body: 'x' }))).toEqual({ ok: false, error: GBP_NO_LOCATION })
    createGbpPostFromPayloadWith.mockResolvedValueOnce({ ok: false, error: 'Not found' })
    expect(await gbpPostExecutor.execute(ctxFor(CANARY, 'cC', { body: 'x' }))).toEqual({ ok: false, error: GBP_POST_FAILED, detail: 'Not found' })
    expect(approveGbpPostWith).not.toHaveBeenCalled()
  })
})

describe('gbp_post discard and cancel', () => {
  it('discardTarget and cancelScheduled go through discardGbpPostWith', async () => {
    discardGbpPostWith.mockResolvedValue({ ok: true })
    const ctx = ctxFor(CANARY, 'cC', { body: 'x' }, 'p1')
    await gbpPostExecutor.discardTarget!({ ...ctx, targetId: 'p1' })
    expect(discardGbpPostWith).toHaveBeenCalledWith(ctx.db, 'p1')
    expect(await gbpPostExecutor.cancelScheduled!({ ...ctx, targetId: 'p1' })).toEqual({ ok: true })
    expect(discardGbpPostWith).toHaveBeenCalledTimes(2)
  })

  it("discardTarget on an already-discarded post is fine; a published one is kept; anything else throws", async () => {
    discardGbpPostWith.mockResolvedValue({ ok: false, error: 'Already handled' })
    seedPost('pGone', 'cC', 'DISCARDED')
    // Published from the GBP tool page's Review tab after the action failed (or published with a failed
    // name write): nothing to take back, so dismiss can succeed and keep the target.
    seedPost('pPub', 'cC', 'PUBLISHED')
    seedPost('pOdd', 'cC', 'QUEUED')
    const ctx = ctxFor(CANARY, 'cC', { body: 'x' })
    await expect(gbpPostExecutor.discardTarget!({ ...ctx, targetId: 'pGone' })).resolves.toBeUndefined()
    await expect(gbpPostExecutor.discardTarget!({ ...ctx, targetId: 'pPub' })).resolves.toBe('kept')
    // A real failure (the post is still open but the discard didn't take) still throws: try again.
    await expect(gbpPostExecutor.discardTarget!({ ...ctx, targetId: 'pOdd' })).rejects.toThrow()
  })

  it('cancelScheduled refusal is a plain text', async () => {
    discardGbpPostWith.mockResolvedValue({ ok: false, error: 'Already handled' })
    const ctx = ctxFor(CANARY, 'cC', { body: 'x' })
    expect(await gbpPostExecutor.cancelScheduled!({ ...ctx, targetId: 'p1' })).toEqual({
      ok: false,
      error: "There's no schedule to cancel.",
      detail: 'Already handled',
    })
  })

  it('isCancellable is true only for a SCHEDULED post the agency can see', async () => {
    seedPost('pSch', 'cC', 'SCHEDULED', new Date('2026-12-20T09:00:00Z'))
    seedPost('pPub', 'cC', 'PUBLISHED')
    const canary = db.scoped(CANARY) as unknown as TenantDb
    expect(await gbpPostExecutor.isCancellable!(canary, 'pSch')).toBe(true)
    expect(await gbpPostExecutor.isCancellable!(canary, 'pPub')).toBe(false)
    expect(await gbpPostExecutor.isCancellable!(db.scoped(OTHER) as unknown as TenantDb, 'pSch')).toBe(false)
  })
})

describe('gbp_review_reply', () => {
  it('preflight passes and execute posts the reply with the record as target', async () => {
    postGbpReplyWith.mockResolvedValue({ ok: true })
    const ctx = ctxFor(CANARY, 'cC', { reviewId: 'rev1', text: 'Thank you!' })
    expect(await gbpReviewReplyExecutor.preflight(ctx)).toBeNull()
    expect(await gbpReviewReplyExecutor.execute(ctx)).toEqual({ ok: true, note: 'Reply posted.' })
    expect(postGbpReplyWith).toHaveBeenCalledWith(ctx.db, 'rev1', 'Thank you!', 'u1')
    expect(ctx.saveTarget).toHaveBeenCalledWith('rec1')
  })

  it('review reply: already replied refused', async () => {
    expect(await gbpReviewReplyExecutor.preflight(ctxFor(CANARY, 'cC', { reviewId: 'rev2', text: 'Hi' }))).toEqual({ error: REVIEW_HAS_REPLY })
    expect(await gbpReviewReplyExecutor.preflight(ctxFor(CANARY, 'cC', { reviewId: 'rev3', text: 'Hi' }))).toEqual({ error: REVIEW_HAS_REPLY })
    expect(postGbpReplyWith).not.toHaveBeenCalled()
  })

  it('review reply: off refuses, replyToReview not called', async () => {
    process.env.OUTBOUND_MODE = 'off'
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await gbpReviewReplyExecutor.preflight(ctxFor(CANARY, 'cC', { reviewId: 'rev1', text: 'Hi' }))).toEqual({ error: GBP_REPLY_OFF })
    warn.mockRestore()
    expect(postGbpReplyWith).not.toHaveBeenCalled()
    expect(replyToReview).not.toHaveBeenCalled()
  })

  it('review reply: no login is refused with the connect text', async () => {
    checkClientLogin.mockResolvedValue({ ok: false, code: 'missing' })
    expect(await gbpReviewReplyExecutor.preflight(ctxFor(CANARY, 'cC', { reviewId: 'rev1', text: 'Hi' }))).toEqual({ error: GBP_CONNECT })
  })

  it("review of agency A's client refused for agency B", async () => {
    // Agency B's own client, naming A's review id; and A's client id through B's db.
    expect(await gbpReviewReplyExecutor.preflight(ctxFor(OTHER, 'cB', { reviewId: 'rev1', text: 'Hi' }))).toEqual({ error: REVIEW_UNAVAILABLE })
    expect(await gbpReviewReplyExecutor.preflight(ctxFor(OTHER, 'cC', { reviewId: 'rev1', text: 'Hi' }))).toEqual({ error: REVIEW_UNAVAILABLE })
    // Another client of the same agency doesn't own the review either.
    expect(await gbpReviewReplyExecutor.preflight(ctxFor(CANARY, 'cN', { reviewId: 'rev1', text: 'Hi' }))).toEqual({ error: REVIEW_UNAVAILABLE })
    expect(postGbpReplyWith).not.toHaveBeenCalled()
  })

  it('a failed reply gives the plain text; its target discards to nothing, so it can still be edited', async () => {
    postGbpReplyWith.mockResolvedValue({ error: 'GBP PUT 403: denied' })
    const ctx = ctxFor(CANARY, 'cC', { reviewId: 'rev1', text: 'Hi' })
    expect(await gbpReviewReplyExecutor.execute(ctx)).toEqual({ ok: false, error: GBP_REPLY_FAILED, detail: 'GBP PUT 403: denied' })
    await expect(gbpReviewReplyExecutor.discardTarget!({ ...ctx, targetId: 'rec1' })).resolves.toBeUndefined()
  })

  it('the target is saved before the reply is sent, so a run whose claim is gone sends nothing', async () => {
    postGbpReplyWith.mockResolvedValue({ ok: true })
    const ctx = ctxFor(CANARY, 'cC', { reviewId: 'rev1', text: 'Hi' })
    ctx.saveTarget.mockRejectedValueOnce(new Error('claim lost'))
    await expect(gbpReviewReplyExecutor.execute(ctx)).rejects.toThrow('claim lost')
    expect(postGbpReplyWith).not.toHaveBeenCalled()
  })
})

describe('gbp_post to a chosen location (parity 2026-12-12)', () => {
  const LOC_C2 = 'accounts/2/locations/21'
  beforeEach(() => {
    getClientGbpLocationNames.mockImplementation(async (id: string) => (id === 'cH' ? [LOC_H] : [LOC_C, LOC_C2]))
  })

  it('preflight checks the chosen location, not the first', async () => {
    process.env.OUTBOUND_MODE = 'test'
    process.env.OUTBOUND_TEST_ALLOWLIST = LOC_C2
    expect(await gbpPostExecutor.preflight(ctxFor(CANARY, 'cC', { body: 'Hello', locationId: '21' }))).toBeNull()
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await gbpPostExecutor.preflight(ctxFor(CANARY, 'cC', { body: 'Hello' }))).toEqual({ error: GBP_POST_OFF })
    warn.mockRestore()
  })

  it('a location no longer linked to the client is refused', async () => {
    expect(await gbpPostExecutor.preflight(ctxFor(CANARY, 'cC', { body: 'Hello', locationId: '99' }))).toEqual({ error: GBP_LOCATION_GONE })
  })

  it('execute passes the location id to the post helper', async () => {
    seedPost('p1', 'cC', 'PUBLISHED')
    const ctx = ctxFor(CANARY, 'cC', { body: 'Hello', locationId: '21', locationTitle: 'Second' })
    expect((await gbpPostExecutor.execute(ctx)).ok).toBe(true)
    expect(createGbpPostFromPayloadWith.mock.calls[0][2]).toMatchObject({ body: 'Hello', locationId: '21' })
  })

  it("the helper's gone-location error reaches staff as is", async () => {
    createGbpPostFromPayloadWith.mockResolvedValue({ ok: false, error: GBP_LOCATION_GONE })
    const ctx = ctxFor(CANARY, 'cC', { body: 'Hello', locationId: '21' })
    expect(await gbpPostExecutor.execute(ctx)).toEqual({ ok: false, error: GBP_LOCATION_GONE })
  })
})

describe('live', () => {
  const FUTURE = new Date('2026-12-20T09:00:00Z')

  it('a post: the scheduled time while it waits, else now; null without a post', async () => {
    seedPost('out', 'cC', 'PUBLISHED')
    seedPost('waits', 'cC', 'SCHEDULED', FUTURE)
    const at = (id: string | null) => gbpPostExecutor.live!.at(ctxFor(CANARY, 'cC', {}, id), id)
    expect([await at('out'), await at('waits'), await at('gone'), await at(null)]).toEqual([NOW, FUTURE, null, null])
  })

  it('a post holds only when PUBLISHED, past its own time, for its own agency', async () => {
    const ids = ['QUEUED', 'SCHEDULED', 'PUBLISHED', 'FAILED', 'DISCARDED']
    for (const s of ids) seedPost(s, 'cC', s)
    seedPost('early', 'cC', 'PUBLISHED', FUTURE)
    const held = async (agencyId: string) => [
      ...(await gbpPostExecutor.live!.holds!(db.scoped(agencyId) as unknown as TenantDb, [...ids, 'early', 'gone'], NOW)).keys(),
    ]
    expect(await held(CANARY)).toEqual(['PUBLISHED'])
    expect(await held(OTHER)).toEqual([])
  })

  it('a post that holds carries its own text and button, and whether its image is still the one the action saved', async () => {
    const row = { clientAccountId: 'cC', status: 'PUBLISHED', scheduledFor: null, body: 'Text', ctaType: 'BOOK', ctaUrl: 'https://a.test', imageDriveFileId: 'd' }
    t.gbpPost.push({ ...row, id: 'own', imageSource: 'AGENT' }, { ...row, id: 'manual', imageSource: 'MANUAL' }, { ...row, id: 'noId', imageSource: 'AGENT', imageDriveFileId: null })
    const held = await gbpPostExecutor.live!.holds!(db.scoped(CANARY) as unknown as TenantDb, ['own', 'manual', 'noId'], NOW)
    const post = { body: 'Text', ctaType: 'BOOK', ctaUrl: 'https://a.test' }
    expect(Object.fromEntries(held)).toEqual({ own: { post, runImage: true }, manual: { post, runImage: false }, noId: { post, runImage: false } })
  })

  it('a reply and a profile update are live at once with no second check; drafts, SEO fixes and Drive files never are', async () => {
    for (const kind of ['gbp_review_reply', 'gbp_profile_update'] as const) {
      const live = ACTION_EXECUTORS[kind]!.live!
      expect(await live.at(ctxFor(CANARY, 'cC', {}, 'rec1'), 'rec1')).toEqual(NOW)
      expect(live.holds).toBeUndefined()
    }
    const withLive = Object.entries(ACTION_EXECUTORS).filter(([, e]) => e.live).map(([kind]) => kind)
    expect(withLive.sort()).toEqual(['gbp_post', 'gbp_profile_update', 'gbp_review_reply', 'social_post'])
  })
})
