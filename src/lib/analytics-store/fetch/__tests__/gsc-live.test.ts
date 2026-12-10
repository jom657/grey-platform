/**
 * @jest-environment node
 */
const googleJson = jest.fn()
jest.mock('../google-http', () => ({ googleJson: (...a: unknown[]) => googleJson(...a) }))
jest.mock('../session', () => ({
  FetchSession: class {
    constructor(public source: unknown, public login: unknown) {}
    call(_k: string, fn: (l: unknown) => Promise<unknown>) {
      return fn(this.login)
    }
  },
}))

import { gscLiveQuery, gscLiveRequest, type GscLiveParams } from '../gsc'
import { googleLogin, source } from './fixture'

const SOURCE = source('GOOGLE_GSC', 'https://example-roofing.test/')
const LOGIN = googleLogin('tok')
const P: GscLiveParams = { startDate: '2026-11-01', endDate: '2026-11-30', dimensions: ['query'], filters: [], searchType: 'web', dataState: 'final', rowLimit: 100, startRow: 0 }

beforeEach(() => googleJson.mockReset())

it('gscLiveRequest builds dimensions, an and-group of filters, type, dataState and paging', () => {
  expect(gscLiveRequest({ startDate: '2026-11-01', endDate: '2026-11-30', dimensions: ['query', 'page'], filters: [{ dimension: 'page', operator: 'contains', expression: '/roofing' }], searchType: 'web', dataState: 'all', rowLimit: 100, startRow: 200 }))
    .toEqual({ startDate: '2026-11-01', endDate: '2026-11-30', dimensions: ['query', 'page'], type: 'web', dataState: 'all', rowLimit: 100, startRow: 200, dimensionFilterGroups: [{ groupType: 'and', filters: [{ dimension: 'page', operator: 'contains', expression: '/roofing' }] }] })
})
it('gscLiveRequest leaves out dimensionFilterGroups with no filters', () => {
  expect(gscLiveRequest({ ...P, filters: [] })).not.toHaveProperty('dimensionFilterGroups')
})
it('gscLiveQuery names the keys and rounds ctr and position', async () => {
  googleJson.mockResolvedValue({ rows: [{ keys: ['roof repair', 'https://a.test/r'], clicks: 3, impressions: 40, ctr: 0.075123, position: 4.567 }], responseAggregationType: 'byPage' })
  expect(await gscLiveQuery(SOURCE, LOGIN, { ...P, dimensions: ['query', 'page'] })).toEqual([{ query: 'roof repair', page: 'https://a.test/r', clicks: 3, impressions: 40, ctr: 0.0751, position: 4.6 }])
})
it('gscLiveQuery returns no rows for an empty answer and throws on an unexpected shape', async () => {
  googleJson.mockResolvedValue({ responseAggregationType: 'auto' })
  expect(await gscLiveQuery(SOURCE, LOGIN, P)).toEqual([])
  googleJson.mockResolvedValue({})
  await expect(gscLiveQuery(SOURCE, LOGIN, P)).rejects.toThrow()
})
