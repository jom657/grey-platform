/**
 * @jest-environment node
 */
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: {} }))

type Row = { id: string; agencyId: string }
const CLIENTS: Row[] = [
  { id: 'cM1', agencyId: 'agency_magnet' },
  { id: 'cB1', agencyId: 'agB' },
  { id: 'cB2', agencyId: 'agB' },
  { id: 'cB3', agencyId: 'agB' },
]
const SOURCES: Record<string, string[]> = { cB1: ['123'], cB3: ['123', '456'] }
const sourceQueries: { agencyId: string; args: { where: { dataSource: { clientAccountId: string } } } }[] = []
jest.mock('@/lib/tenant/db', () => ({
  tenantDb: (agencyId: string) => ({
    clientAccount: {
      findFirst: (args: { where: { id: string } }) => Promise.resolve(CLIENTS.find((r) => r.agencyId === agencyId && r.id === args.where.id) ?? null),
    },
    clientDataSourceId: {
      findMany: (args: { where: { dataSource: { clientAccountId: string } } }) => {
        sourceQueries.push({ agencyId, args })
        return Promise.resolve(
          (SOURCES[args.where.dataSource.clientAccountId] ?? []).map((externalId) => ({
            analyticsKey: `k${externalId}`, service: 'GOOGLE_GBP', externalId, timeZone: null, currency: null, active: true, linkStatus: null,
          })),
        )
      },
    },
  }),
}))

const getLocationProfile = jest.fn()
const getLocationAttributes = jest.fn()
const fullLocationName = jest.fn()
const listClientLocations = jest.fn()
const listRecentReviews = jest.fn()
const listLocalPosts = jest.fn()
const listMedia = jest.fn()
jest.mock('@/lib/gbp/api', () => ({
  getLocationProfile: (...a: unknown[]) => getLocationProfile(...a),
  getLocationAttributes: (...a: unknown[]) => getLocationAttributes(...a),
  fullLocationName: (...a: unknown[]) => fullLocationName(...a),
  listClientLocations: (...a: unknown[]) => listClientLocations(...a),
  listRecentReviews: (...a: unknown[]) => listRecentReviews(...a),
  listLocalPosts: (...a: unknown[]) => listLocalPosts(...a),
  listMedia: (...a: unknown[]) => listMedia(...a),
}))

import { registerAgentGoogleTools } from '../mcp/google-tools'
import { CLIENT_SCOPE_REFUSAL, type RunContext } from '../run-context'
import { ClientLoginError } from '@/lib/platform/client-login'

type Result = { content: { text: string }[]; isError?: boolean }
type Handler = (args: Record<string, unknown>) => Promise<Result>
function setup(agencyId: string, clientAccountId: string | null) {
  const handlers: Record<string, Handler> = {}
  const ctx: RunContext = {
    token: { agencyId, clientAccountId, chatId: 'c', agentKey: 'seo', exp: Date.now() + 60000 },
    agency: { id: agencyId, kind: agencyId === 'agency_magnet' ? 'HOUSE' : 'WHITE_LABEL', name: 'N' },
  }
  registerAgentGoogleTools({ tool: (n: string, _d: string, _s: unknown, h: Handler) => { handlers[n] = h } } as never, ctx)
  return handlers
}
const text = (r: Result) => r.content[0].text
const body = (r: Result) => JSON.parse(r.content[0].text)
const call = (args: Record<string, unknown> = {}) => setup('agB', null).gbp_read({ clientAccountId: 'cB1', ...args })

beforeEach(() => {
  sourceQueries.length = 0
  for (const m of [getLocationProfile, getLocationAttributes, fullLocationName, listClientLocations, listRecentReviews, listLocalPosts, listMedia]) m.mockReset()
  fullLocationName.mockResolvedValue('accounts/9/locations/123')
  listClientLocations.mockResolvedValue([
    { name: 'accounts/9/locations/123', title: 'Acme Roofing' },
    { name: 'accounts/9/locations/456', title: 'Acme Gutters' },
  ])
  getLocationProfile.mockResolvedValue({ title: 'Acme Roofing', primaryCategory: 'Roofing contractor' })
  getLocationAttributes.mockResolvedValue([{ name: 'attributes/x', values: [true] }])
  listRecentReviews.mockResolvedValue({
    averageRating: 4.6,
    totalReviewCount: 87,
    reviews: [{ reviewId: 'r1', name: 'n', reviewer: 'J', starRating: 5, comment: 'x'.repeat(2500), createTime: 't', reply: { comment: 'thanks', updateTime: 'u' } }],
  })
  listLocalPosts.mockResolvedValue([{ name: 'p1', summary: 'hi' }])
  listMedia.mockResolvedValue(new Array(12).fill({ name: 'm' }))
})

describe('gbp_read', () => {
  it("agency B token is refused agency A client by id, with no Google call", async () => {
    const r = await setup('agB', null).gbp_read({ clientAccountId: 'cM1' })
    expect(r.isError).toBe(true)
    expect(text(r)).toBe(`Error: ${CLIENT_SCOPE_REFUSAL}`)
    expect(getLocationProfile).not.toHaveBeenCalled()
    expect(fullLocationName).not.toHaveBeenCalled()
    expect(sourceQueries).toEqual([])
  })

  it('refuses a sibling client for a client-level token, before argument checks', async () => {
    const r = await setup('agB', 'cB1').gbp_read({ clientAccountId: 'cB2', locationId: '999' })
    expect(text(r)).toBe(`Error: ${CLIENT_SCOPE_REFUSAL}`)
  })

  it("refuses a location that is not one of the client's", async () => {
    const r = await call({ locationId: '999' })
    expect(text(r)).toBe("Error: That Business Profile isn't one of this client's.")
    expect(getLocationProfile).not.toHaveBeenCalled()
  })

  it("no GBP id gives \"isn't connected\"", async () => {
    const r = await setup('agB', null).gbp_read({ clientAccountId: 'cB2' })
    expect(text(r)).toBe("Error: Business Profile isn't connected for this client yet.")
    expect(fullLocationName).not.toHaveBeenCalled()
  })

  it("a login that can't see the location says so", async () => {
    fullLocationName.mockResolvedValue(null)
    expect(text(await call())).toBe("Error: The connected login can't see this Business Profile.")
    expect(getLocationProfile).not.toHaveBeenCalled()
  })

  it('returns all four sections by default, with comments cut', async () => {
    const b = body(await call())
    expect(b.location).toEqual({ id: '123', title: 'Acme Roofing' })
    expect(b.locations).toBeUndefined()
    expect(b.profile).toMatchObject({ title: 'Acme Roofing', attributes: [{ name: 'attributes/x' }] })
    expect(b.reviews).toMatchObject({ averageRating: 4.6, totalReviewCount: 87, items: [{ reviewId: 'r1', reply: { comment: 'thanks' } }] })
    expect(b.reviews.items[0].comment).toHaveLength(2000)
    expect(b.posts).toEqual([{ name: 'p1', summary: 'hi' }])
    expect(b.photos).toEqual({ count: 12, capped: false })
    expect(listRecentReviews).toHaveBeenCalledWith('cB1', 'accounts/9/locations/123', 20)
    expect(listLocalPosts).toHaveBeenCalledWith('cB1', 'accounts/9/locations/123', 10)
    expect(listMedia).toHaveBeenCalledWith('accounts/9/locations/123', 'cB1')
  })

  it('keeps an oversized result within 50,000 characters, with a marker', async () => {
    const item = (i: number) => ({ reviewId: `r${i}`, name: 'n', reviewer: 'J', starRating: 5, comment: 'x'.repeat(2500), createTime: 't', reply: { comment: 'y'.repeat(2500), updateTime: 'u' } })
    listRecentReviews.mockResolvedValue({ averageRating: 4.6, totalReviewCount: 87, reviews: Array.from({ length: 50 }, (_, i) => item(i)) })
    const r = await call({ reviewsLimit: 50 })
    expect(text(r).length).toBeLessThanOrEqual(50_000)
    const b = body(r)
    expect(b.reviews.items.length).toBeGreaterThan(0)
    expect(b.reviews.items.length).toBeLessThan(50)
    expect(b.reviews.items[0].reviewId).toBe('r0')
    expect(b.reviews.truncated).toMatch(/More reviews/)
    expect(b.profile.title).toBe('Acme Roofing')
  })

  it('has no marker when everything fits', async () => {
    expect(body(await call()).reviews.truncated).toBeUndefined()
  })

  it('marks photos capped at 500', async () => {
    listMedia.mockResolvedValue(new Array(500).fill({ name: 'm' }))
    expect(body(await call({ include: ['photos'] })).photos).toEqual({ count: 500, capped: true })
  })

  it('feature off and broken login come back as readable errors', async () => {
    getLocationProfile.mockRejectedValue(new ClientLoginError('broken', 'GOOGLE_GBP', 'AGENCY'))
    expect(text(await call())).toBe('Error: The Business Profile login for this client needs to be reconnected.')
    getLocationProfile.mockRejectedValue(new ClientLoginError('feature_off', 'GOOGLE_GBP'))
    expect(text(await call())).toBe('Error: Business Profile is off for this agency.')
  })

  it('one failing section keeps the others, and the raw text stays out', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {})
    listLocalPosts.mockRejectedValue(new Error('GBP GET 500: internal'))
    const b = body(await call())
    expect(b.posts).toEqual({ error: "This part couldn't be read right now." })
    expect(b.profile.title).toBe('Acme Roofing')
    expect(JSON.stringify(b)).not.toMatch(/internal/)
    expect(log).toHaveBeenCalledWith(expect.any(String), 'GBP GET 500: internal')
    log.mockRestore()
  })

  it('lists the locations when the client has more than one', async () => {
    const b = body(await setup('agB', null).gbp_read({ clientAccountId: 'cB3', locationId: 'locations/456' }))
    expect(b.locations).toEqual([{ id: '123', title: 'Acme Roofing' }, { id: '456', title: 'Acme Gutters' }])
    expect(fullLocationName).toHaveBeenCalledWith('cB3', '456')
  })

  it('only the asked sections are read', async () => {
    await call({ include: ['reviews'] })
    expect(getLocationProfile).not.toHaveBeenCalled()
    expect(getLocationAttributes).not.toHaveBeenCalled()
    expect(listLocalPosts).not.toHaveBeenCalled()
    expect(listMedia).not.toHaveBeenCalled()
    expect(listRecentReviews).toHaveBeenCalledWith('cB1', 'accounts/9/locations/123', 20)
  })
})
