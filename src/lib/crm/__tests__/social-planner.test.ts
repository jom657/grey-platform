/**
 * @jest-environment node
 */
// HighLevel Social Planner (W3 Task 10). crmFetch is mocked with the shapes pinned from HighLevel's
// public API docs (see the module header); outbound.ts is real.
import { fakeToolDb } from '@/lib/tool-pages/__tests__/fake-content-db'
import type { TenantDb } from '@/lib/tenant/db'
import { OutboundBlockedError } from '@/lib/platform/outbound'

type Row = Record<string, unknown>
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let db: any
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  get default() {
    return db.root
  },
}))
const crmFetch = jest.fn()
jest.mock('../client', () => ({ crmFetch: (...a: unknown[]) => crmFetch(...a) }))

import {
  HIGHLEVEL_PLATFORM,
  NO_ADMIN_USER,
  SocialPlannerAmbiguousError,
  SOCIAL_PLANNER_SCOPES,
  clientHighLevelLocation,
  createSocialPlannerPost,
  listSocialAccounts,
  pickAccounts,
  uploadSocialMedia,
} from '../social-planner'
import { REQUESTED_SCOPES } from '../oauth'

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, statusText: 'x', json: async () => body, text: async () => JSON.stringify(body) })

// Fixtures in the shapes HighLevel documents.
const ACCOUNTS = {
  success: true,
  statusCode: 200,
  results: {
    accounts: [
      { id: 'acc-fb', name: 'Shop Page', platform: 'facebook', isExpired: false, active: true },
      { id: 'acc-ig', name: 'shop', platform: 'instagram', isExpired: true, active: true },
      { id: 'acc-g', name: 'Shop GBP', platform: 'google', isExpired: false, active: true },
      { id: 'acc-li', name: 'Shop LI', platform: 'linkedin', isExpired: false, active: false },
    ],
    groups: [],
  },
}
const USERS = { users: [{ id: 'u-member', roles: { type: 'account', role: 'user' } }, { id: 'u-admin', roles: { type: 'account', role: 'admin' } }] }
const CREATED = { success: true, statusCode: 201, message: 'Created', results: { post: { _id: 'post-123' } } }

const ENV = { ...process.env }
beforeEach(() => {
  jest.clearAllMocks()
  process.env.OUTBOUND_MODE = 'live'
})
afterAll(() => {
  process.env = ENV
})

describe('createSocialPlannerPost', () => {
  beforeEach(() => {
    crmFetch.mockImplementation(async (_loc: string, path: string) => (path.startsWith('/users/') ? json(USERS) : json(CREATED, 201)))
  })
  const NOW = new Date('2026-12-10T12:00:00Z')

  it('create post body matches the pinned shape', async () => {
    const res = await createSocialPlannerPost('loc1', { accountIds: ['acc-fb'], summary: 'Hello', mediaUrls: ['https://cdn.test/a.png'], scheduleDate: null }, NOW)
    expect(res).toEqual({ postId: 'post-123' })
    expect(crmFetch).toHaveBeenNthCalledWith(1, 'loc1', '/users/?locationId=loc1', {})
    const [loc, path, init] = crmFetch.mock.calls[1]
    expect(loc).toBe('loc1')
    expect(path).toBe('/social-media-posting/loc1/posts')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({
      accountIds: ['acc-fb'],
      summary: 'Hello',
      media: [{ url: 'https://cdn.test/a.png', type: 'image/png' }],
      status: 'published',
      type: 'post',
      userId: 'u-admin',
    })
  })

  it('schedule passes scheduleDate as ISO', async () => {
    const at = new Date('2026-12-20T09:00:00Z')
    await createSocialPlannerPost('loc1', { accountIds: ['acc-fb'], summary: 'Hello', mediaUrls: [], scheduleDate: at }, NOW)
    expect(JSON.parse(crmFetch.mock.calls[1][2].body)).toMatchObject({ status: 'scheduled', scheduleDate: '2026-12-20T09:00:00.000Z', media: [] })
  })

  it('a schedule already past is sent as published, with no scheduleDate', async () => {
    await createSocialPlannerPost('loc1', { accountIds: ['a'], summary: 'x', mediaUrls: [], scheduleDate: new Date('2026-12-01T00:00:00Z') }, NOW)
    const body = JSON.parse(crmFetch.mock.calls[1][2].body)
    expect(body.status).toBe('published')
    expect(body).not.toHaveProperty('scheduleDate')
  })

  it('no admin user fails with the fixed text and posts nothing', async () => {
    crmFetch.mockImplementation(async () => json({ users: [{ id: 'u1', roles: { role: 'user' } }] }))
    await expect(createSocialPlannerPost('loc1', { accountIds: ['a'], summary: 'x', mediaUrls: [], scheduleDate: null }, NOW)).rejects.toThrow(NO_ADMIN_USER)
    expect(crmFetch).toHaveBeenCalledTimes(1)
  })

  it('a non-2xx response throws with the status', async () => {
    crmFetch.mockImplementation(async (_l: string, path: string) => (path.startsWith('/users/') ? json(USERS) : json({ message: 'bad' }, 422)))
    await expect(createSocialPlannerPost('loc1', { accountIds: ['a'], summary: 'x', mediaUrls: [], scheduleDate: null }, NOW)).rejects.toThrow(/422/)
  })
})

describe('create outcomes', () => {
  const NOW = new Date('2026-12-10T12:00:00Z')
  const input = { accountIds: ['a'], summary: 'x', mediaUrls: [], scheduleDate: null }
  const withCreate = (create: () => unknown) =>
    crmFetch.mockImplementation(async (_l: string, path: string) => (path.startsWith('/users/') ? json(USERS) : create()))

  it('a 4xx is a plain error (not created)', async () => {
    withCreate(() => json({ message: 'bad' }, 422))
    const e = await createSocialPlannerPost('loc1', input, NOW).catch((x) => x)
    expect(e).toBeInstanceOf(Error)
    expect(e).not.toBeInstanceOf(SocialPlannerAmbiguousError)
  })

  it.each([
    ['a 5xx', () => json({}, 503)],
    ['a 2xx with no id', () => json({ results: {} }, 201)],
    ['a network error or timeout', () => Promise.reject(new Error('HighLevel request timed out after 30s'))],
  ])('%s is ambiguous', async (_n, create) => {
    withCreate(create as () => unknown)
    await expect(createSocialPlannerPost('loc1', input, NOW)).rejects.toBeInstanceOf(SocialPlannerAmbiguousError)
  })
})

describe('uploadSocialMedia', () => {
  it('posts multipart form data and returns the hosted url', async () => {
    crmFetch.mockResolvedValue(json({ url: 'https://cdn.test/hosted.jpg', fileId: 'f1' }))
    const url = await uploadSocialMedia('loc1', { name: 'post.jpg', mimeType: 'image/jpeg', data: Buffer.from([1, 2, 3]) })
    expect(url).toBe('https://cdn.test/hosted.jpg')
    const [, path, init] = crmFetch.mock.calls[0]
    expect(path).toBe('/medias/upload-file')
    expect(init.method).toBe('POST')
    expect(init.body).toBeInstanceOf(FormData)
    const file = (init.body as FormData).get('file') as File
    expect(file.name).toBe('post.jpg')
    expect(file.type).toBe('image/jpeg')
    expect((init.body as FormData).get('name')).toBe('post.jpg')
  })
})

describe('off refuses before crmFetch', () => {
  it.each(['off', 'test'])('OUTBOUND_MODE=%s', async (mode) => {
    process.env.OUTBOUND_MODE = mode
    delete process.env.OUTBOUND_TEST_ALLOWLIST
    await expect(uploadSocialMedia('loc1', { name: 'a.jpg', mimeType: 'image/jpeg', data: Buffer.from('x') })).rejects.toBeInstanceOf(OutboundBlockedError)
    await expect(createSocialPlannerPost('loc1', { accountIds: ['a'], summary: 'x', mediaUrls: [], scheduleDate: null })).rejects.toBeInstanceOf(OutboundBlockedError)
    await expect(listSocialAccounts('loc1')).rejects.toBeInstanceOf(OutboundBlockedError)
    expect(crmFetch).not.toHaveBeenCalled()
  })
})

describe('accounts', () => {
  it('lists accounts with expired flags', async () => {
    crmFetch.mockResolvedValue(json(ACCOUNTS))
    const accounts = await listSocialAccounts('loc1')
    expect(crmFetch).toHaveBeenCalledWith('loc1', '/social-media-posting/loc1/accounts', {})
    expect(accounts.map((a) => [a.id, a.expired])).toEqual([['acc-fb', false], ['acc-ig', true], ['acc-g', false], ['acc-li', true]])
  })

  it('pickAccounts maps channels and skips expired', async () => {
    crmFetch.mockResolvedValue(json(ACCOUNTS))
    const accounts = await listSocialAccounts('loc1')
    expect(pickAccounts(accounts, ['FACEBOOK', 'GBP'])).toEqual({ accountIds: ['acc-fb', 'acc-g'], missing: [] })
    expect(pickAccounts(accounts, ['FACEBOOK', 'INSTAGRAM', 'LINKEDIN', 'X', 'TUMBLR'])).toEqual({
      accountIds: ['acc-fb'],
      missing: ['INSTAGRAM', 'LINKEDIN', 'X', 'TUMBLR'],
    })
    expect(HIGHLEVEL_PLATFORM.X).toBe('twitter')
    expect(HIGHLEVEL_PLATFORM.GBP).toBe('google')
  })
})

describe('clientHighLevelLocation', () => {
  const scopes = SOCIAL_PLANNER_SCOPES.join(' ')
  let t: Record<string, Row[]>
  function setup(installScopes: string) {
    t = {
      agency: [{ id: 'agA' }, { id: 'agB' }],
      clientAccount: [{ id: 'cA', agencyId: 'agA' }, { id: 'cB', agencyId: 'agB' }, { id: 'cNone', agencyId: 'agA' }],
      clientDataSource: [{ id: 'ds1', clientAccountId: 'cA', service: 'GHL' }],
      clientDataSourceId: [
        { id: 'old', dataSourceId: 'ds1', service: 'GHL', externalId: 'locOld', active: false, releasedAt: null },
        { id: 'id1', dataSourceId: 'ds1', service: 'GHL', externalId: 'locA', active: true, releasedAt: null },
      ],
      ghlLocation: [{ locationId: 'locA', scopes: installScopes }],
    }
    db = fakeToolDb(t)
    return (agencyId: string) => db.scoped(agencyId) as unknown as TenantDb
  }

  it("location read through the client's own data source id: agency B can't resolve agency A's client", async () => {
    const scoped = setup(scopes)
    expect(await clientHighLevelLocation(scoped('agA'), 'cA')).toEqual({ locationId: 'locA', canPost: true })
    expect(await clientHighLevelLocation(scoped('agB'), 'cA')).toBeNull()
    expect(await clientHighLevelLocation(scoped('agA'), 'cNone')).toBeNull()
  })

  it('null without an install row', async () => {
    const scoped = setup(scopes)
    t.ghlLocation.length = 0
    expect(await clientHighLevelLocation(scoped('agA'), 'cA')).toBeNull()
  })

  it('canPost false without planner scopes', async () => {
    expect((await clientHighLevelLocation(setup('contacts.readonly users.readonly')('agA'), 'cA'))?.canPost).toBe(false)
    // Whole-scope membership, not a substring: a longer scope that merely contains the name doesn't count.
    expect((await clientHighLevelLocation(setup('xsocialplanner/post.write socialplanner/account.readonly medias.write users.readonly')('agA'), 'cA'))?.canPost).toBe(false)
    expect((await clientHighLevelLocation(setup(`${scopes}\nlocations.readonly`)('agA'), 'cA'))?.canPost).toBe(true)
  })

  it('the oauth install asks for every planner scope', () => {
    for (const s of SOCIAL_PLANNER_SCOPES) expect(REQUESTED_SCOPES).toContain(s)
  })
})
