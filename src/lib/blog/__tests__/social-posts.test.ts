/**
 * @jest-environment node
 */
// ClientSocialPost's write path (W3 Task 9): create, publish (now or scheduled), retry, cancel, and the
// scheduled-posts tick. Connectors are mocked; featureBlockFor and outbound.ts are real, over the
// in-memory tool db (scoped = tenantDb(agencyId), root = prisma).
import { fakeToolDb } from '@/lib/tool-pages/__tests__/fake-content-db'
import type { TenantDb } from '@/lib/tenant/db'

type Row = Record<string, unknown>
type Tables = {
  agency: Row[]
  clientAccount: Row[]
  clientSocialPost: Row[]
  clientDataSource: Row[]
  clientDataSourceId: Row[]
  ghlLocation: Row[]
}
let db: ReturnType<typeof fakeToolDb<Tables>>
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  get default() {
    return db.root
  },
}))

const publish: Record<string, jest.Mock> = { FACEBOOK: jest.fn(), INSTAGRAM: jest.fn(), LINKEDIN: jest.fn() }
jest.mock('@/lib/blog/channels', () => ({
  getConnector: (channel: string) =>
    publish[channel] ? { channel, isConnected: async () => true, publish: (...a: unknown[]) => publish[channel](...a) } : null,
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

import { SocialPlannerAmbiguousError } from '@/lib/crm/social-planner'
import {
  cancelClientSocialPostWith,
  createClientSocialPostWith,
  publishClientSocialPost,
  resolveSocialRoute,
  socialImageUrl,
  socialOutcomeText,
} from '../social-posts'
import { publishDueClientSocialPosts } from '../social-post-scheduler'
import { verifyMediaToken } from '@/lib/meta/public-media'

const A = 'agHouse'
const B = 'agCanary'
const PLANNER_SCOPES = 'socialplanner/post.write socialplanner/account.readonly medias.write users.readonly'
const NOW = new Date('2026-12-10T12:00:00Z')
const LATER = new Date('2026-12-20T09:00:00Z')

let t: Tables
const scoped = (agencyId: string) => db.scoped(agencyId) as unknown as TenantDb

function tables(): Tables {
  return {
    agency: [
      { id: A, name: 'House', kind: 'HOUSE', features: ['tool:content'] },
      { id: B, name: 'Canary', kind: 'WHITE_LABEL', features: ['tool:content'] },
      { id: 'agOff', name: 'Off Agency', kind: 'WHITE_LABEL', features: [] },
    ],
    clientAccount: [
      { id: 'cA', agencyId: A, businessName: 'House Client', status: 'ACTIVE' },
      { id: 'cB', agencyId: B, businessName: 'Canary Client', status: 'ACTIVE' },
      { id: 'cOff', agencyId: 'agOff', businessName: 'Off Client', status: 'ACTIVE' },
      { id: 'cGone', agencyId: B, businessName: 'Gone Client', status: 'CANCELLED' },
    ],
    clientSocialPost: [],
    // Canary client cB has HighLevel location locB (planner scopes granted); cA has none.
    clientDataSource: [{ id: 'dsB', clientAccountId: 'cB', service: 'GHL' }],
    clientDataSourceId: [{ id: 'idB', dataSourceId: 'dsB', service: 'GHL', externalId: 'locB', active: true, releasedAt: null }],
    ghlLocation: [{ locationId: 'locB', scopes: `contacts.readonly ${PLANNER_SCOPES}` }],
  }
}

function seed(row: Row): Row {
  const full = {
    via: 'PLATFORM',
    text: 'Winter tune-ups are 20% off.',
    link: null,
    channels: ['FACEBOOK'],
    imageDriveFileId: null,
    scheduledFor: null,
    status: 'QUEUED',
    results: [],
    error: null,
    source: 'agent',
    publishedAt: null,
    ...row,
  }
  t.clientSocialPost.push(full)
  db = fakeToolDb(t)
  return t.clientSocialPost.find((p) => p.id === row.id)!
}

const post = (id: string) => t.clientSocialPost.find((p) => p.id === id)!

const ENV = { ...process.env }
beforeEach(() => {
  jest.clearAllMocks()
  process.env.OUTBOUND_MODE = 'live'
  process.env.AUTH_SECRET = 's'
  process.env.NEXT_PUBLIC_APP_URL = 'https://app.test'
  t = tables()
  db = fakeToolDb(t)
  publish.FACEBOOK.mockResolvedValue({ externalId: 'fb1', url: 'https://www.facebook.com/fb1' })
  publish.INSTAGRAM.mockResolvedValue({ externalId: 'ig1' })
  publish.LINKEDIN.mockResolvedValue({ externalId: 'li1' })
})
afterAll(() => {
  process.env = ENV
})

describe('createClientSocialPostWith', () => {
  const input = { via: 'PLATFORM' as const, text: 'Hello', channels: ['FACEBOOK' as const], source: 'agent' as const }

  it('creates a QUEUED post for a visible client', async () => {
    const res = await createClientSocialPostWith(scoped(B), 'cB', { ...input, link: 'https://example.com', scheduledFor: LATER, imageDriveFileId: 'f1' }, 'u1')
    expect(res.ok).toBe(true)
    const row = t.clientSocialPost[0]
    expect(row).toMatchObject({
      clientAccountId: 'cB',
      via: 'PLATFORM',
      status: 'QUEUED',
      text: 'Hello',
      link: 'https://example.com',
      channels: ['FACEBOOK'],
      imageDriveFileId: 'f1',
      scheduledFor: LATER,
      source: 'agent',
      createdById: 'u1',
    })
  })

  it('create needs tool:content', async () => {
    const res = await createClientSocialPostWith(scoped('agOff'), 'cOff', input, 'u1')
    expect(res).toEqual({ ok: false, error: expect.stringContaining("doesn't have Content turned on") })
    expect(t.clientSocialPost).toHaveLength(0)
  })

  it('foreign client Not found', async () => {
    expect(await createClientSocialPostWith(scoped(B), 'cA', input, 'u1')).toEqual({ ok: false, error: 'Not found' })
    expect(t.clientSocialPost).toHaveLength(0)
  })
})

describe('publishClientSocialPost', () => {
  it('posts every channel and rolls up to PUBLISHED', async () => {
    seed({ id: 'p1', clientAccountId: 'cB', channels: ['FACEBOOK', 'LINKEDIN'], link: 'https://example.com' })
    expect(await publishClientSocialPost(scoped(B), 'p1', NOW)).toEqual({ ok: true, status: 'PUBLISHED' })
    expect(publish.FACEBOOK).toHaveBeenCalledWith({ clientAccountId: 'cB', text: 'Winter tune-ups are 20% off.', link: 'https://example.com', imageUrl: null, title: null })
    expect(publish.LINKEDIN).toHaveBeenCalledTimes(1)
    expect(post('p1')).toMatchObject({
      status: 'PUBLISHED',
      publishedAt: NOW,
      error: null,
      results: [
        { channel: 'FACEBOOK', status: 'PUBLISHED', externalId: 'fb1', url: 'https://www.facebook.com/fb1' },
        { channel: 'LINKEDIN', status: 'PUBLISHED', externalId: 'li1' },
      ],
    })
  })

  it('future schedule claims SCHEDULED, no connector call', async () => {
    seed({ id: 'p1', clientAccountId: 'cB', scheduledFor: LATER })
    expect(await publishClientSocialPost(scoped(B), 'p1', NOW)).toEqual({ ok: true, status: 'SCHEDULED' })
    expect(post('p1').status).toBe('SCHEDULED')
    expect(publish.FACEBOOK).not.toHaveBeenCalled()
    // Publishing it again while scheduled is still "scheduled", and still posts nothing.
    expect(await publishClientSocialPost(scoped(B), 'p1', NOW)).toEqual({ ok: true, status: 'SCHEDULED' })
    expect(publish.FACEBOOK).not.toHaveBeenCalled()
  })

  it('a partial result keeps what went out, with the outcome text and the raw errors apart', async () => {
    publish.INSTAGRAM.mockRejectedValueOnce(new Error('(#10) Application does not have permission'))
    seed({ id: 'p1', clientAccountId: 'cB', channels: ['FACEBOOK', 'INSTAGRAM'], imageDriveFileId: 'f1' })
    const res = await publishClientSocialPost(scoped(B), 'p1', NOW)
    expect(res).toEqual({
      ok: false,
      status: 'PARTIAL',
      error: 'Posted to Facebook. Instagram failed.',
      detail: 'Instagram: (#10) Application does not have permission',
    })
    expect(post('p1')).toMatchObject({ status: 'PARTIAL', error: 'Instagram: (#10) Application does not have permission' })
  })

  it('retry posts only the failed channel', async () => {
    seed({
      id: 'p1',
      clientAccountId: 'cB',
      channels: ['FACEBOOK', 'INSTAGRAM'],
      imageDriveFileId: 'f1',
      status: 'PARTIAL',
      results: [
        { channel: 'FACEBOOK', status: 'PUBLISHED', externalId: 'fb0' },
        { channel: 'INSTAGRAM', status: 'FAILED', error: 'boom' },
      ],
    })
    expect(await publishClientSocialPost(scoped(B), 'p1', NOW)).toEqual({ ok: true, status: 'PUBLISHED' })
    expect(publish.FACEBOOK).not.toHaveBeenCalled()
    expect(publish.INSTAGRAM).toHaveBeenCalledTimes(1)
    expect(publish.INSTAGRAM.mock.calls[0][0].imageUrl).toMatch(/^https:\/\/app\.test\/api\/blog\/public-media\//)
    expect(post('p1').results).toEqual([
      { channel: 'FACEBOOK', status: 'PUBLISHED', externalId: 'fb0' },
      { channel: 'INSTAGRAM', status: 'PUBLISHED', externalId: 'ig1' },
    ])
  })

  it('each accepted channel is recorded before the next is tried', async () => {
    seed({ id: 'p1', clientAccountId: 'cB', channels: ['FACEBOOK', 'INSTAGRAM'] })
    publish.INSTAGRAM.mockImplementationOnce(async () => {
      // Facebook already accepted: it is on the row while Instagram is still going.
      expect(post('p1')).toMatchObject({ status: 'PUBLISHING', results: [{ channel: 'FACEBOOK', status: 'PUBLISHED' }] })
      throw new Error('down')
    })
    expect((await publishClientSocialPost(scoped(B), 'p1', NOW)).status).toBe('PARTIAL')
  })

  it('every channel failing is FAILED', async () => {
    publish.FACEBOOK.mockRejectedValueOnce(new Error('Reconnect Facebook'))
    seed({ id: 'p1', clientAccountId: 'cB' })
    expect(await publishClientSocialPost(scoped(B), 'p1', NOW)).toEqual({
      ok: false,
      status: 'FAILED',
      error: 'Facebook failed.',
      detail: 'Facebook: Reconnect Facebook',
    })
    expect(post('p1')).toMatchObject({ status: 'FAILED', publishedAt: null })
  })

  it('two concurrent publishes post once', async () => {
    seed({ id: 'p1', clientAccountId: 'cB', channels: ['FACEBOOK', 'LINKEDIN'] })
    const [x, y] = await Promise.all([publishClientSocialPost(scoped(B), 'p1', NOW), publishClientSocialPost(scoped(B), 'p1', NOW)])
    expect(publish.FACEBOOK).toHaveBeenCalledTimes(1)
    expect(publish.LINKEDIN).toHaveBeenCalledTimes(1)
    expect([x.ok, y.ok].filter(Boolean)).toHaveLength(1)
    // The loser sees the post in flight (PUBLISHING): it may have posted, so never "try again".
    expect([x, y].find((r) => !r.ok)).toMatchObject({ ok: false, status: 'FAILED', error: 'Some channels may have posted. Check them before asking again.' })
  })

  it('a platform post left PUBLISHING says check the channels, and nothing is sent', async () => {
    seed({ id: 'p1', clientAccountId: 'cB', channels: ['FACEBOOK', 'LINKEDIN'], status: 'PUBLISHING', results: [{ channel: 'FACEBOOK', status: 'PUBLISHED', externalId: 'fb1' }] })
    expect(await publishClientSocialPost(scoped(B), 'p1', NOW)).toEqual({
      ok: false,
      status: 'FAILED',
      error: 'Some channels may have posted. Check them before asking again.',
      detail: 'post PUBLISHING',
    })
    expect(publish.FACEBOOK).not.toHaveBeenCalled()
    expect(publish.LINKEDIN).not.toHaveBeenCalled()
  })

  it('posts from a fresh read after the claim: a channel an earlier run recorded meanwhile is not sent again', async () => {
    seed({ id: 'p1', clientAccountId: 'cB', channels: ['FACEBOOK', 'LINKEDIN'], status: 'PUBLISHING' })
    const d = scoped(B)
    const read = d.clientSocialPost.findFirst as unknown as jest.Mock
    const real = read.getMockImplementation()!
    read.mockImplementationOnce(async (args: unknown) => {
      // This approval reads the post while the first (swept but alive) run is posting...
      const snapshot = { ...(await real(args)) }
      // ...which then records Facebook and ends PARTIAL before this approval claims.
      Object.assign(post('p1'), { status: 'PARTIAL', results: [{ channel: 'FACEBOOK', status: 'PUBLISHED', externalId: 'fb1' }, { channel: 'LINKEDIN', status: 'FAILED', error: 'x' }] })
      return snapshot
    })
    expect(await publishClientSocialPost(d, 'p1', NOW)).toEqual({ ok: true, status: 'PUBLISHED' })
    expect(publish.FACEBOOK).not.toHaveBeenCalled()
    expect(publish.LINKEDIN).toHaveBeenCalledTimes(1)
    expect(post('p1')).toMatchObject({ status: 'PUBLISHED' })
  })

  it("agency B's db can't publish agency A's post", async () => {
    seed({ id: 'pA', clientAccountId: 'cA' })
    expect(await publishClientSocialPost(scoped(B), 'pA', NOW)).toEqual({ ok: false, status: 'FAILED', error: 'Not found' })
    expect(publish.FACEBOOK).not.toHaveBeenCalled()
    expect(post('pA').status).toBe('QUEUED')
  })

  it('OUTBOUND_MODE=off throws before the claim; nothing is posted', async () => {
    process.env.OUTBOUND_MODE = 'off'
    seed({ id: 'p1', clientAccountId: 'cB' })
    await expect(publishClientSocialPost(scoped(B), 'p1', NOW)).rejects.toThrow(/Outbound social blocked/)
    expect(post('p1').status).toBe('QUEUED')
    expect(publish.FACEBOOK).not.toHaveBeenCalled()
  })

})

describe('HighLevel route', () => {
  beforeEach(() => {
    listSocialAccounts.mockResolvedValue([
      { id: 'acc-fb', platform: 'facebook', name: 'Page', expired: false },
      { id: 'acc-ig', platform: 'instagram', name: 'IG', expired: false },
    ])
    uploadSocialMedia.mockResolvedValue('https://cdn.test/post.jpg')
    createSocialPlannerPost.mockResolvedValue({ postId: 'hl1' })
    fetchFullImage.mockResolvedValue(Buffer.from([0xff, 0xd8, 0xff]))
  })

  it('HIGHLEVEL route sends once and records externalId', async () => {
    seed({ id: 'p1', clientAccountId: 'cB', via: 'HIGHLEVEL', channels: ['FACEBOOK', 'INSTAGRAM'], link: 'https://example.com', imageDriveFileId: 'f1' })
    expect(await publishClientSocialPost(scoped(B), 'p1', NOW)).toEqual({ ok: true, status: 'PUBLISHED' })
    expect(fetchFullImage).toHaveBeenCalledWith('f1', { clientAccountId: 'cB' })
    expect(uploadSocialMedia).toHaveBeenCalledWith('locB', { name: 'post.jpg', mimeType: 'image/jpeg', data: Buffer.from([0xff, 0xd8, 0xff]) })
    expect(createSocialPlannerPost).toHaveBeenCalledWith(
      'locB',
      { accountIds: ['acc-fb', 'acc-ig'], summary: 'Winter tune-ups are 20% off.\n\nhttps://example.com', mediaUrls: ['https://cdn.test/post.jpg'], scheduleDate: null },
      NOW,
    )
    expect(post('p1')).toMatchObject({ status: 'PUBLISHED', publishedAt: NOW })
    expect(post('p1').results).toEqual([
      { channel: 'FACEBOOK', status: 'PUBLISHED', externalId: 'hl1' },
      { channel: 'INSTAGRAM', status: 'PUBLISHED', externalId: 'hl1' },
    ])
    // Approving again makes no second HighLevel post.
    expect(await publishClientSocialPost(scoped(B), 'p1', NOW)).toEqual({ ok: true, status: 'PUBLISHED' })
    expect(createSocialPlannerPost).toHaveBeenCalledTimes(1)
    expect(publish.FACEBOOK).not.toHaveBeenCalled()
  })

  it('a future time is HighLevel schedule: SCHEDULED, sent once, the tick skips it', async () => {
    seed({ id: 'p1', clientAccountId: 'cB', via: 'HIGHLEVEL', scheduledFor: LATER })
    expect(await publishClientSocialPost(scoped(B), 'p1', NOW)).toEqual({ ok: true, status: 'SCHEDULED' })
    expect(createSocialPlannerPost.mock.calls[0][1]).toMatchObject({ scheduleDate: LATER })
    expect(post('p1').status).toBe('SCHEDULED')
    expect(await publishClientSocialPost(scoped(B), 'p1', NOW)).toEqual({ ok: true, status: 'SCHEDULED' })
    expect(createSocialPlannerPost).toHaveBeenCalledTimes(1)
    expect(await cancelClientSocialPostWith(scoped(B), 'p1')).toEqual({ ok: false, error: 'Already handled' })
  })

  it('a channel with no HighLevel account fails with its name and sends nothing', async () => {
    seed({ id: 'p1', clientAccountId: 'cB', via: 'HIGHLEVEL', channels: ['FACEBOOK', 'LINKEDIN'] })
    expect(await publishClientSocialPost(scoped(B), 'p1', NOW)).toEqual({
      ok: false,
      status: 'FAILED',
      error: "LinkedIn isn't connected in HighLevel for this client.",
    })
    expect(createSocialPlannerPost).not.toHaveBeenCalled()
    expect(post('p1').status).toBe('FAILED')
  })

  it('without the planner scopes it fails with Reconnect and never uses the channels', async () => {
    t.ghlLocation[0].scopes = 'contacts.readonly'
    seed({ id: 'p1', clientAccountId: 'cB', via: 'HIGHLEVEL' })
    expect(await publishClientSocialPost(scoped(B), 'p1', NOW)).toEqual({
      ok: false,
      status: 'FAILED',
      error: 'Reconnect HighLevel for this client to allow social posts.',
    })
    expect(createSocialPlannerPost).not.toHaveBeenCalled()
    expect(publish.FACEBOOK).not.toHaveBeenCalled()
  })

  it('a provider error is a fixed text for staff, raw text in detail, and a retry may post', async () => {
    createSocialPlannerPost.mockRejectedValueOnce(new Error('HighLevel POST /posts -> 422: bad'))
    seed({ id: 'p1', clientAccountId: 'cB', via: 'HIGHLEVEL' })
    expect(await publishClientSocialPost(scoped(B), 'p1', NOW)).toEqual({
      ok: false,
      status: 'FAILED',
      error: 'Posting through HighLevel failed. Try again.',
      detail: 'HighLevel POST /posts -> 422: bad',
    })
    expect(await publishClientSocialPost(scoped(B), 'p1', NOW)).toEqual({ ok: true, status: 'PUBLISHED' })
  })

  const UNCLEAR = "HighLevel may have received this post. Check the client's Social Planner before asking again."

  it('a 4xx on create is FAILED and approving again retries it', async () => {
    createSocialPlannerPost.mockRejectedValueOnce(new Error('HighLevel POST /posts -> 422: bad'))
    seed({ id: 'p1', clientAccountId: 'cB', via: 'HIGHLEVEL' })
    expect((await publishClientSocialPost(scoped(B), 'p1', NOW)).ok).toBe(false)
    expect(post('p1').status).toBe('FAILED')
    expect(await publishClientSocialPost(scoped(B), 'p1', NOW)).toEqual({ ok: true, status: 'PUBLISHED' })
    expect(createSocialPlannerPost).toHaveBeenCalledTimes(2)
  })

  it('an unclear create (timeout, 5xx) stays PUBLISHING and approving again makes no second post', async () => {
    createSocialPlannerPost.mockRejectedValueOnce(new SocialPlannerAmbiguousError('timed out'))
    seed({ id: 'p1', clientAccountId: 'cB', via: 'HIGHLEVEL' })
    expect(await publishClientSocialPost(scoped(B), 'p1', NOW)).toEqual({ ok: false, status: 'FAILED', error: UNCLEAR, detail: 'timed out' })
    expect(post('p1')).toMatchObject({ status: 'PUBLISHING', error: UNCLEAR })
    expect(await publishClientSocialPost(scoped(B), 'p1', NOW)).toMatchObject({ ok: false, error: UNCLEAR })
    expect(createSocialPlannerPost).toHaveBeenCalledTimes(1)
  })

  it('a failed save after the post id came back is retried once, then stays PUBLISHING with the id logged', async () => {
    const err = jest.spyOn(console, 'error').mockImplementation(() => {})
    seed({ id: 'p1', clientAccountId: 'cB', via: 'HIGHLEVEL' })
    const handle = scoped(B)
    const real = handle.clientSocialPost.update as jest.Mock
    const orig = real.getMockImplementation()!
    // Save fails once: the retry saves it.
    real.mockRejectedValueOnce(new Error('db down'))
    expect(await publishClientSocialPost(handle, 'p1', NOW)).toEqual({ ok: true, status: 'PUBLISHED' })
    expect(createSocialPlannerPost).toHaveBeenCalledTimes(1)
    // Save fails twice: PUBLISHING, same text, id logged, and approving again posts nothing.
    seed({ id: 'p2', clientAccountId: 'cB', via: 'HIGHLEVEL' })
    const h2 = scoped(B)
    const upd = h2.clientSocialPost.update as jest.Mock
    upd.mockImplementation(async (a: { data: Record<string, unknown> }) => {
      if (a.data.status) throw new Error('db down')
      return orig(a)
    })
    const res = await publishClientSocialPost(h2, 'p2', NOW)
    expect(res).toMatchObject({ ok: false, error: UNCLEAR })
    expect(post('p2').status).toBe('PUBLISHING')
    expect(err).toHaveBeenCalledWith(expect.stringContaining('hl1'), expect.any(String))
    expect(await publishClientSocialPost(h2, 'p2', NOW)).toMatchObject({ ok: false, error: UNCLEAR })
    expect(createSocialPlannerPost).toHaveBeenCalledTimes(2)
    err.mockRestore()
  })

  it('OUTBOUND_MODE=off refuses before claiming or sending', async () => {
    process.env.OUTBOUND_MODE = 'off'
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    seed({ id: 'p1', clientAccountId: 'cB', via: 'HIGHLEVEL' })
    await expect(publishClientSocialPost(scoped(B), 'p1', NOW)).rejects.toThrow(/Outbound crm blocked/)
    warn.mockRestore()
    expect(post('p1').status).toBe('QUEUED')
    expect(listSocialAccounts).not.toHaveBeenCalled()
  })
})

describe('cancelClientSocialPostWith', () => {
  it('cancel a scheduled post', async () => {
    seed({ id: 'p1', clientAccountId: 'cB', status: 'SCHEDULED', scheduledFor: LATER })
    expect(await cancelClientSocialPostWith(scoped(B), 'p1')).toEqual({ ok: true })
    expect(post('p1').status).toBe('CANCELLED')
  })

  it('QUEUED, FAILED and PARTIAL cancel; PUBLISHED, PUBLISHING and CANCELLED are Already handled', async () => {
    for (const [id, status] of [['q', 'QUEUED'], ['f', 'FAILED'], ['pa', 'PARTIAL']]) {
      seed({ id, clientAccountId: 'cB', status })
      expect(await cancelClientSocialPostWith(scoped(B), id)).toEqual({ ok: true })
    }
    for (const [id, status] of [['pub', 'PUBLISHED'], ['run', 'PUBLISHING'], ['c', 'CANCELLED']]) {
      seed({ id, clientAccountId: 'cB', status })
      expect(await cancelClientSocialPostWith(scoped(B), id)).toEqual({ ok: false, error: 'Already handled' })
      expect(post(id).status).toBe(status)
    }
  })

  it("agency B can't cancel agency A's post", async () => {
    seed({ id: 'pA', clientAccountId: 'cA', status: 'SCHEDULED', scheduledFor: LATER })
    expect(await cancelClientSocialPostWith(scoped(B), 'pA')).toEqual({ ok: false, error: 'Not found' })
    expect(post('pA').status).toBe('SCHEDULED')
  })
})

describe('publishDueClientSocialPosts', () => {
  it('due tick publishes and skips HIGHLEVEL rows', async () => {
    seed({ id: 'due', clientAccountId: 'cA', status: 'SCHEDULED', scheduledFor: new Date(NOW.getTime() - 60_000) })
    seed({ id: 'dueB', clientAccountId: 'cB', status: 'SCHEDULED', scheduledFor: new Date(NOW.getTime() - 30_000), channels: ['LINKEDIN'] })
    seed({ id: 'future', clientAccountId: 'cB', status: 'SCHEDULED', scheduledFor: LATER })
    seed({ id: 'ghl', clientAccountId: 'cB', status: 'SCHEDULED', via: 'HIGHLEVEL', scheduledFor: new Date(NOW.getTime() - 60_000) })
    expect(await publishDueClientSocialPosts(NOW)).toEqual({ published: 2, failed: 0 })
    expect(post('due').status).toBe('PUBLISHED')
    expect(post('dueB').status).toBe('PUBLISHED')
    expect(post('future').status).toBe('SCHEDULED')
    expect(post('ghl').status).toBe('SCHEDULED')
    // Each agency's post went out on its own client.
    expect(publish.FACEBOOK).toHaveBeenCalledWith(expect.objectContaining({ clientAccountId: 'cA' }))
    expect(publish.LINKEDIN).toHaveBeenCalledWith(expect.objectContaining({ clientAccountId: 'cB' }))
  })

  it('a feature turned off or a cancelled client fails the due post, without posting', async () => {
    seed({ id: 'off', clientAccountId: 'cOff', status: 'SCHEDULED', scheduledFor: NOW })
    seed({ id: 'gone', clientAccountId: 'cGone', status: 'SCHEDULED', scheduledFor: NOW })
    expect(await publishDueClientSocialPosts(NOW)).toEqual({ published: 0, failed: 2 })
    expect(post('off')).toMatchObject({ status: 'FAILED', error: 'Content is off for this agency.' })
    expect(post('gone')).toMatchObject({ status: 'FAILED', error: 'This client is cancelled, so nothing can run for it.' })
    expect(publish.FACEBOOK).not.toHaveBeenCalled()
  })

  it('a failed channel leaves the post FAILED, never SCHEDULED again', async () => {
    publish.FACEBOOK.mockRejectedValueOnce(new Error('down'))
    seed({ id: 'due', clientAccountId: 'cA', status: 'SCHEDULED', scheduledFor: NOW })
    expect(await publishDueClientSocialPosts(NOW)).toEqual({ published: 0, failed: 1 })
    expect(post('due').status).toBe('FAILED')
    expect(await publishDueClientSocialPosts(NOW)).toEqual({ published: 0, failed: 0 })
    expect(publish.FACEBOOK).toHaveBeenCalledTimes(1)
  })
})

describe('helpers', () => {
  it('socialOutcomeText names channels from the fixed map', () => {
    expect(
      socialOutcomeText([
        { channel: 'FACEBOOK', status: 'PUBLISHED' },
        { channel: 'GBP', status: 'PUBLISHED' },
        { channel: 'INSTAGRAM', status: 'FAILED', error: 'raw provider text' },
        { channel: 'X', status: 'FAILED' },
      ]),
    ).toBe('Posted to Facebook and Business Profile. Instagram and X failed.')
  })

  it('socialImageUrl signs a social token, falling back to the Drive link off public https', () => {
    expect(socialImageUrl({ id: 'p1', imageDriveFileId: null })).toBeNull()
    const url = socialImageUrl({ id: 'p1', imageDriveFileId: 'f1' })!
    expect(verifyMediaToken(url.split('/').pop()!)).toEqual({ kind: 'social', id: 'p1' })
    process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000'
    expect(socialImageUrl({ id: 'p1', imageDriveFileId: 'f1' })).toBe('https://drive.google.com/uc?export=view&id=f1')
  })

  it("resolveSocialRoute: HighLevel for a linked client, the platform's channels otherwise", async () => {
    expect(await resolveSocialRoute(scoped(B), 'cB')).toEqual({ via: 'HIGHLEVEL', locationId: 'locB', canPost: true })
    expect(await resolveSocialRoute(scoped(A), 'cA')).toEqual({ via: 'PLATFORM' })
    t.ghlLocation[0].scopes = 'contacts.readonly'
    expect(await resolveSocialRoute(scoped(B), 'cB')).toEqual({ via: 'HIGHLEVEL', locationId: 'locB', canPost: false })
  })

  it("agency A's db can't resolve agency B's HighLevel client", async () => {
    expect(await resolveSocialRoute(scoped(A), 'cB')).toEqual({ via: 'PLATFORM' })
  })
})
