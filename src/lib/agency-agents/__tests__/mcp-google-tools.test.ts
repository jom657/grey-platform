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
const GA_SOURCES: Record<string, string[]> = { cB1: ['777'], cB3: ['777', '888'] }
const GSC_SOURCES: Record<string, string[]> = { cB1: ['https://a.test/'], cB3: ['https://a.test/', 'sc-domain:b.test'] }
const sourceQueries: { agencyId: string; args: unknown }[] = []
jest.mock('@/lib/tenant/db', () => ({
  tenantDb: (agencyId: string) => ({
    clientAccount: {
      findFirst: (args: { where: { id: string } }) => Promise.resolve(CLIENTS.find((r) => r.agencyId === agencyId && r.id === args.where.id) ?? null),
    },
    clientDataSourceId: {
      findMany: (args: { where: { service: string; dataSource: { clientAccountId: string } } }) => {
        sourceQueries.push({ agencyId, args })
        const table = args.where.service === 'GOOGLE_GSC' ? GSC_SOURCES : args.where.service === 'GOOGLE_GA' ? GA_SOURCES : SOURCES
        return Promise.resolve(
          (table[args.where.dataSource.clientAccountId] ?? []).map((externalId) => ({
            analyticsKey: `k${externalId}`, service: args.where.service, externalId, timeZone: null, currency: null, active: true, linkStatus: null,
          })),
        )
      },
    },
  }),
}))

const getLocationProfile = jest.fn()
const getCategories = jest.fn()
const getLocationAttributes = jest.fn()
const fullLocationName = jest.fn()
const listClientLocations = jest.fn()
const listRecentReviews = jest.fn()
const listLocalPosts = jest.fn()
const listMedia = jest.fn()
// categoryServiceTypes is recorded, and reads its categories from the getCategories mock (its own
// US / en fallback is tested in api-profile-write.test.ts).
const categoryServiceTypes = jest.fn(async (c: string, ids: string[]) => {
  const { serviceTypesOf } = jest.requireActual('@/lib/gbp/profile-patch')
  return serviceTypesOf(ids.length ? await getCategories(c, ids) : [])
})
jest.mock('@/lib/gbp/api', () => ({
  getLocationProfile: (...a: unknown[]) => getLocationProfile(...a),
  categoryServiceTypes: (...a: [string, string[]]) => categoryServiceTypes(...a),
  getLocationAttributes: (...a: unknown[]) => getLocationAttributes(...a),
  fullLocationName: (...a: unknown[]) => fullLocationName(...a),
  listClientLocations: (...a: unknown[]) => listClientLocations(...a),
  listRecentReviews: (...a: unknown[]) => listRecentReviews(...a),
  listLocalPosts: (...a: unknown[]) => listLocalPosts(...a),
  listMedia: (...a: unknown[]) => listMedia(...a),
}))

const resolveFetchLogin = jest.fn()
jest.mock('@/lib/analytics-store/fetch/login', () => ({ resolveFetchLogin: (...a: unknown[]) => resolveFetchLogin(...a) }))
const gscLiveQuery = jest.fn()
jest.mock('@/lib/analytics-store/fetch/gsc', () => ({
  ...jest.requireActual('@/lib/analytics-store/fetch/gsc'),
  gscLiveQuery: (...a: unknown[]) => gscLiveQuery(...a),
}))

const ga4LiveReport = jest.fn()
jest.mock('@/lib/analytics-store/fetch/ga4', () => ({
  ...jest.requireActual('@/lib/analytics-store/fetch/ga4'),
  ga4LiveReport: (...a: unknown[]) => ga4LiveReport(...a),
}))

import { registerAgentGoogleTools } from '../mcp/google-tools'
import { CLIENT_SCOPE_REFUSAL, type RunContext } from '../run-context'
import { ClientLoginError } from '@/lib/platform/client-login'
import { FetchHttpError } from '@/lib/analytics-store/fetch/types'
import { Ga4QuotaExhaustedError } from '@/lib/analytics-store/fetch/rate-limit'
import { MAX_INLINE_CHARS } from '../mcp/tool-kit'

type Result = { content: { text: string }[]; isError?: boolean }
type Handler = (args: Record<string, unknown>) => Promise<Result>
function setup(agencyId: string, clientAccountId: string | null) {
  const handlers: Record<string, Handler> = {}
  const ctx: RunContext = {
    token: { agencyId, clientAccountId, chatId: 'c', agentKey: 'assistant', access: 'AGENCY', exp: Date.now() + 60000 },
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
  for (const m of [getLocationProfile, getCategories, getLocationAttributes, fullLocationName, listClientLocations, listRecentReviews, listLocalPosts, listMedia]) m.mockReset()
  fullLocationName.mockResolvedValue('accounts/9/locations/123')
  listClientLocations.mockResolvedValue([
    { name: 'accounts/9/locations/123', title: 'Acme Roofing' },
    { name: 'accounts/9/locations/456', title: 'Acme Gutters' },
  ])
  getLocationProfile.mockResolvedValue({
    title: 'Acme Roofing',
    primaryCategory: 'Roofing contractor',
    primaryCategoryId: 'categories/gcid:roofing_contractor',
    additionalCategoryIds: [],
    regionCode: null,
    languageCode: null,
    services: [{ kind: 'structured', serviceTypeId: 'job_type_id:roof_repair', name: null, description: null, price: null }],
  })
  getCategories.mockResolvedValue([
    { id: 'categories/gcid:roofing_contractor', name: 'Roofing contractor', serviceTypes: [{ serviceTypeId: 'job_type_id:roof_repair', name: 'Roof repair' }] },
  ])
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

  it('profile carries category ids, named services and service types', async () => {
    const b = body(await call())
    expect(b.profile.categoryIds).toEqual({ primary: 'categories/gcid:roofing_contractor', additional: [] })
    expect(b.profile.services[0]).toMatchObject({ kind: 'structured', name: 'Roof repair' })
    expect(b.profile.serviceTypes).toContainEqual(expect.objectContaining({ serviceTypeId: 'job_type_id:roof_repair', categoryId: 'categories/gcid:roofing_contractor' }))
    expect(categoryServiceTypes).toHaveBeenCalledWith('cB1', ['categories/gcid:roofing_contractor'], null, null)
  })

  it('a failed service type read keeps the profile', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {})
    getCategories.mockRejectedValue(new Error('GBP GET 500: x'))
    const b = body(await call())
    expect(b.profile.title).toBe('Acme Roofing')
    expect(b.profile.serviceTypes).toEqual([])
    expect(b.profile.services[0].name).toBeNull()
    log.mockRestore()
  })

  it('agency B token still refused agency A client, no service type read', async () => {
    await setup('agB', null).gbp_read({ clientAccountId: 'cM1' })
    expect(getCategories).not.toHaveBeenCalled()
  })

  it('does not ask for service types when only reviews are wanted', async () => {
    await call({ include: ['reviews'] })
    expect(getCategories).not.toHaveBeenCalled()
  })

  it('cuts service types to 200 with a marker', async () => {
    getCategories.mockResolvedValue([
      { id: 'categories/gcid:roofing_contractor', name: 'R', serviceTypes: Array.from({ length: 250 }, (_, i) => ({ serviceTypeId: `t${i}`, name: 'n' })) },
    ])
    const b = body(await call({ include: ['profile'] }))
    expect(b.profile.serviceTypes).toHaveLength(200)
    expect(b.profile.serviceTypesTruncated).toMatch(/More service types/)
  })

  it('cuts posts, then service types, to stay within 50,000 characters', async () => {
    const typesOf = (idLen: number) => [
      { id: 'categories/gcid:roofing_contractor', name: 'R', serviceTypes: Array.from({ length: 300 }, (_, i) => ({ serviceTypeId: `${'s'.repeat(idLen)}_${i}`, name: 'n'.repeat(idLen === 10 ? 5 : 100) })) },
    ]
    getCategories.mockResolvedValue(typesOf(10))
    listLocalPosts.mockResolvedValue(Array.from({ length: 20 }, (_, i) => ({ name: `p${i}`, summary: 'z'.repeat(1500) })))
    const r = await call({ include: ['profile', 'posts'], postsLimit: 20 })
    expect(text(r).length).toBeLessThanOrEqual(50_000)
    const b = body(r)
    expect(b.posts.truncated).toMatch(/More posts/)
    expect(b.posts.items[0].name).toBe('p0')

    // No reviews, posts cut to nothing and 200 long service types: the types are cut too.
    getCategories.mockResolvedValue(typesOf(150))
    listLocalPosts.mockResolvedValue(Array.from({ length: 20 }, (_, i) => ({ name: `p${i}`, summary: 'z'.repeat(20000) })))
    const r2 = await call({ include: ['profile', 'posts'], postsLimit: 20 })
    expect(text(r2).length).toBeLessThanOrEqual(50_000)
    const b2 = body(r2)
    expect(b2.profile.serviceTypes.length).toBeGreaterThan(0)
    expect(b2.profile.serviceTypes.length).toBeLessThan(200)
    expect(b2.profile.serviceTypesTruncated).toMatch(/More service types/)
  })

  it('services too long to fit are cut with a marker, after reviews, posts and types', async () => {
    getLocationProfile.mockResolvedValue({
      title: 'Acme Roofing',
      primaryCategoryId: null,
      additionalCategoryIds: [],
      services: Array.from({ length: 200 }, (_, i) => ({ kind: 'freeform', categoryId: 'c', name: `s${i}`, description: 'd'.repeat(1000), price: null })),
    })
    const r = await call({ include: ['profile'] })
    expect(text(r).length).toBeLessThanOrEqual(50_000)
    const b = body(r)
    expect(b.profile.services.length).toBeGreaterThan(0)
    expect(b.profile.services.length).toBeLessThan(200)
    expect(b.profile.services[0].name).toBe('s0')
    expect(b.profile.servicesTruncated).toMatch(/More services/)
  })
  it('refuses with a readable message when nothing can be cut small enough', async () => {
    getLocationProfile.mockResolvedValue({ title: 'T', primaryCategoryId: null, additionalCategoryIds: [], description: 'x'.repeat(60_000), services: [] })
    const r = await call({ include: ['profile'] })
    expect(r.isError).toBe(true)
    expect(text(r)).toMatch(/too large/)
    expect(text(r).length).toBeLessThan(1000)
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

describe('gsc_query', () => {
  const R = { startDate: '2026-11-01', endDate: '2026-11-30' }
  const rows = (n: number, extra: Record<string, unknown> = {}) =>
    Array.from({ length: n }, (_, i) => ({ query: `q${i}`, clicks: 1, impressions: 10, ctr: 0.1, position: 3.2, ...extra }))
  const gcall = (args: Record<string, unknown> = {}) => setup('agB', null).gsc_query({ clientAccountId: 'cB1', ...R, ...args })

  beforeEach(() => {
    resolveFetchLogin.mockReset().mockResolvedValue({ kind: 'GREY' })
    gscLiveQuery.mockReset().mockResolvedValue(rows(2))
  })

  it('agency B token is refused agency A client by id, with no login resolved', async () => {
    const r = await setup('agB', null).gsc_query({ clientAccountId: 'cM1', ...R })
    expect(r.isError).toBe(true)
    expect(text(r)).toBe(`Error: ${CLIENT_SCOPE_REFUSAL}`)
    expect(resolveFetchLogin).not.toHaveBeenCalled()
    expect(gscLiveQuery).not.toHaveBeenCalled()
    expect(sourceQueries).toEqual([])
  })
  it("client-level token can't name another client of its own agency", async () => {
    expect(text(await setup('agB', 'cB1').gsc_query({ clientAccountId: 'cB2', ...R }))).toBe(`Error: ${CLIENT_SCOPE_REFUSAL}`)
  })
  it("refuses a site that isn't the client's", async () => {
    const r = await gcall({ siteUrl: 'https://other.test/' })
    expect(text(r)).toBe("Error: That Search Console site isn't one of this client's.")
    expect(gscLiveQuery).not.toHaveBeenCalled()
  })
  it('bad range is refused before any call', async () => {
    expect(text(await gcall({ startDate: '2026-11-30', endDate: '2026-11-01' }))).toBe('Error: The start date must be on or before the end date.')
    expect(resolveFetchLogin).not.toHaveBeenCalled()
  })
  it('feature off reads as a tool error', async () => {
    resolveFetchLogin.mockRejectedValue(new ClientLoginError('feature_off', 'GOOGLE_GSC'))
    expect(text(await gcall())).toBe('Error: Analytics is off for this agency.')
  })
  it('a full page sets nextStartRow, a short one does not', async () => {
    gscLiveQuery.mockResolvedValue(rows(100))
    expect(body(await gcall({ rowLimit: 100, startRow: 0 })).nextStartRow).toBe(100)
    gscLiveQuery.mockResolvedValue(rows(40))
    expect(body(await gcall({ rowLimit: 100, startRow: 0 })).nextStartRow).toBeNull()
  })
  it('passes defaults and picks the named site', async () => {
    await setup('agB', null).gsc_query({ clientAccountId: 'cB3', siteUrl: 'sc-domain:b.test', ...R })
    expect(gscLiveQuery.mock.calls[0][0]).toMatchObject({ externalId: 'sc-domain:b.test' })
    expect(gscLiveQuery.mock.calls[0][2]).toMatchObject({ dimensions: ['query'], filters: [], searchType: 'web', dataState: 'final', rowLimit: 100, startRow: 0 })
  })
  it('long rows are cut under the inline limit with nextStartRow', async () => {
    gscLiveQuery.mockResolvedValue(rows(250, { page: 'https://a.test/' + 'x'.repeat(400) }))
    const r = await gcall({ rowLimit: 250, dimensions: ['page'], startRow: 50 })
    expect(r.content[0].text.length).toBeLessThanOrEqual(MAX_INLINE_CHARS)
    expect(body(r).rows.length).toBeLessThan(250)
    expect(body(r).nextStartRow).toBe(50 + body(r).rows.length)
    expect(body(r).truncated).toEqual(expect.any(String))
  })
  it('a real-shaped Search Console 400 shows its reason, cut to 200 characters', async () => {
    const body400 = JSON.stringify({ error: { code: 400, message: 'Invalid value at dimension_filter_groups: ' + 'q'.repeat(400), status: 'INVALID_ARGUMENT' } })
    gscLiveQuery.mockRejectedValue(new FetchHttpError(400, 'Search Console', body400))
    const t = text(await gcall())
    expect(t).toMatch(/^Error: Search Console rejected the query: INVALID_ARGUMENT: Invalid value/)
    expect(t.length).toBeLessThanOrEqual('Error: Search Console rejected the query: '.length + 200)
  })
  it('a Search Console 400 with no reason still reads well', async () => {
    gscLiveQuery.mockRejectedValue(new FetchHttpError(400, 'Search Console', 'garbage'))
    expect(text(await gcall())).toBe('Error: Search Console rejected the query. Check the dimensions, filters and dates.')
  })
  it('a full 25,000-row export says more rows may exist and where to continue', async () => {
    gscLiveQuery.mockResolvedValue(rows(25_000))
    const r = await gcall({ exportCsv: true, startRow: 10 })
    expect(r.content[0].text).toMatch(/startRow 25010 for the rest\.$/)
    expect(JSON.parse(r.content[1].text).nextStartRow).toBe(25_010)
  })
  it('exportCsv returns a summary, then the CSV as a C1 block', async () => {
    gscLiveQuery.mockResolvedValue(rows(3))
    const r = await gcall({ exportCsv: true })
    expect(gscLiveQuery.mock.calls[0][2]).toMatchObject({ rowLimit: 25000 })
    expect(r.content[0].text).toMatch(/^Search Console: 3 rows .* Saved as CSV in \.\/in\/\.$/)
    const res = r.content.at(-1) as unknown as { type: string; resource: { uri: string; mimeType: string; blob: string } }
    expect(res.resource).toMatchObject({ uri: 'agent-file:///search-console-2026-11-01-to-2026-11-30.csv', mimeType: 'text/csv' })
    expect(Buffer.from(res.resource.blob, 'base64').toString().split('\n')[0]).toBe('query,clicks,impressions,ctr,position')
  })
})

describe('ga4_report', () => {
  const R = { startDate: '2026-11-01', endDate: '2026-11-30', metrics: ['sessions'] }
  const rows = (n: number, extra: Record<string, unknown> = {}) => Array.from({ length: n }, (_, i) => ({ sessionSource: `s${i}`, sessions: 5, ...extra }))
  const report = (n: number, rowCount = n, extra: Record<string, unknown> = {}) => ({ rows: rows(n, extra), rowCount, sampled: false, thresholded: false })
  const call = (args: Record<string, unknown> = {}) => setup('agB', null).ga4_report({ clientAccountId: 'cB1', ...R, dimensions: ['sessionSource'], limit: 100, offset: 0, ...args })

  beforeEach(() => {
    resolveFetchLogin.mockReset().mockResolvedValue({ kind: 'GREY' })
    ga4LiveReport.mockReset().mockResolvedValue(report(2))
  })

  it('agency B token is refused agency A client by id, with no login resolved', async () => {
    const r = await call({ clientAccountId: 'cM1' })
    expect(r.isError).toBe(true)
    expect(text(r)).toBe(`Error: ${CLIENT_SCOPE_REFUSAL}`)
    expect(resolveFetchLogin).not.toHaveBeenCalled()
    expect(ga4LiveReport).not.toHaveBeenCalled()
    expect(sourceQueries).toEqual([])
  })
  it("client-level token can't name another client of its own agency", async () => {
    expect(text(await setup('agB', 'cB1').ga4_report({ clientAccountId: 'cB2', ...R }))).toBe(`Error: ${CLIENT_SCOPE_REFUSAL}`)
  })
  it("refuses a property that isn't the client's", async () => {
    expect(text(await call({ propertyId: '999' }))).toBe("Error: That Google Analytics property isn't one of this client's.")
    expect(ga4LiveReport).not.toHaveBeenCalled()
  })
  it("refuses an orderBy on a field that wasn't requested, before any call", async () => {
    expect(text(await call({ orderBy: { field: 'totalUsers', desc: true } }))).toBe('Error: orderBy must name one of the requested metrics or dimensions.')
    expect(resolveFetchLogin).not.toHaveBeenCalled()
    expect(ga4LiveReport).not.toHaveBeenCalled()
  })
  it('accepts an orderBy on a requested dimension', async () => {
    await call({ orderBy: { field: 'sessionSource', desc: false } })
    expect(ga4LiveReport.mock.calls[0][2]).toMatchObject({ orderBy: { field: 'sessionSource', desc: false } })
  })
  it('bad range is refused before any call', async () => {
    expect(text(await call({ startDate: '2026-11-30', endDate: '2026-11-01' }))).toBe('Error: The start date must be on or before the end date.')
    expect(resolveFetchLogin).not.toHaveBeenCalled()
  })
  it("a 400 shows Google's reason only, never the raw body", async () => {
    const e = new FetchHttpError(400, 'GA4', '{"error":{"message":"Field fooBar is not a valid metric."}}')
    e.reason = 'Field fooBar is not a valid metric.'
    ga4LiveReport.mockRejectedValue(e)
    const t = text(await call({ metrics: ['fooBar'] }))
    expect(t).toBe('Error: Google Analytics rejected the report: Field fooBar is not a valid metric.')
    expect(t).not.toMatch(/\{"error"/)
  })
  it('a 400 with no reason gives the generic hint', async () => {
    const real = JSON.stringify({ error: { code: 400, message: "Field foo is not a valid dimension.", status: 'INVALID_ARGUMENT', errors: [{ reason: 'badRequest', message: 'Field foo is not a valid dimension.' }] } })
    ga4LiveReport.mockRejectedValue(new FetchHttpError(400, 'GA4', real))
    expect(text(await call())).toBe("Error: Google Analytics rejected the report: badRequest: Field foo is not a valid dimension.")
    ga4LiveReport.mockRejectedValue(new FetchHttpError(400, 'GA4', 'raw'))
    expect(text(await call())).toBe('Error: Google Analytics rejected the report. Check the metric and dimension names.')
  })
  it('feature off reads as a tool error', async () => {
    resolveFetchLogin.mockRejectedValue(new ClientLoginError('feature_off', 'GOOGLE_GA'))
    expect(text(await call())).toBe('Error: Analytics is off for this agency.')
  })
  it('quota spent reads as busy', async () => {
    ga4LiveReport.mockRejectedValue(new Ga4QuotaExhaustedError('777', new Date(), 'hourly'))
    expect(text(await call())).toBe('Error: Google Analytics is busy right now. Try again later.')
  })
  it('nextOffset while rows remain, null at the end', async () => {
    ga4LiveReport.mockResolvedValue(report(100, 340))
    expect(body(await call({ limit: 100, offset: 0 })).nextOffset).toBe(100)
    ga4LiveReport.mockResolvedValue(report(40, 340))
    expect(body(await call({ limit: 100, offset: 300 })).nextOffset).toBeNull()
  })
  it('passes defaults and picks the named property', async () => {
    await setup('agB', null).ga4_report({ clientAccountId: 'cB3', propertyId: '888', ...R })
    expect(ga4LiveReport.mock.calls[0][0]).toMatchObject({ externalId: '888' })
    expect(ga4LiveReport.mock.calls[0][2]).toMatchObject({ metrics: ['sessions'], dimensions: [], limit: 100, offset: 0 })
  })
  it('long rows are cut under the inline limit with nextOffset and a marker', async () => {
    ga4LiveReport.mockResolvedValue(report(250, 900, { landingPage: '/' + 'x'.repeat(400) }))
    const r = await call({ limit: 250, offset: 50 })
    expect(r.content[0].text.length).toBeLessThanOrEqual(MAX_INLINE_CHARS)
    expect(body(r).rows.length).toBeLessThan(250)
    expect(body(r).nextOffset).toBe(50 + body(r).rows.length)
    expect(body(r).truncated).toEqual(expect.any(String))
  })
  it('exportCsv returns summary first and a CSV block named for the range, dimensions then metrics', async () => {
    ga4LiveReport.mockResolvedValue(report(3))
    const r = await call({ exportCsv: true })
    expect(ga4LiveReport.mock.calls[0][2]).toMatchObject({ limit: 10000 })
    expect(r.content[0].text).toMatch(/^Google Analytics: 3 rows for property 777, .* Saved as CSV in \.\/in\/\.$/)
    const res = r.content.at(-1) as unknown as { resource: { uri: string; mimeType: string; blob: string } }
    expect(res.resource).toMatchObject({ uri: 'agent-file:///google-analytics-2026-11-01-to-2026-11-30.csv', mimeType: 'text/csv' })
    expect(Buffer.from(res.resource.blob, 'base64').toString().split('\n').slice(0, 2)).toEqual(['sessionSource,sessions', 's0,5'])
  })
  it('an export capped at its row limit says more rows exist', async () => {
    ga4LiveReport.mockResolvedValue(report(3, 25000))
    const r = await call({ exportCsv: true, offset: 0 })
    expect(r.content[0].text).toContain('More rows exist (25000 in total)')
    expect(r.content[0].text).toContain('offset 3')
    expect(JSON.parse(r.content[1].text).nextOffset).toBe(3)
  })
})
