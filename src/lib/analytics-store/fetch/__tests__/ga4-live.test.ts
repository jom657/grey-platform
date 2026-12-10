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
const noteGa4Quota = jest.fn()
const acquireGa4Property = jest.fn()
jest.mock('../rate-limit', () => ({
  rateLimiter: { noteGa4Quota: (...a: unknown[]) => noteGa4Quota(...a), acquireGa4Property: (...a: unknown[]) => acquireGa4Property(...a) },
}))

import { ga4LiveReport, ga4LiveRequest, type Ga4LiveParams } from '../ga4'
import { googleLogin, source } from './fixture'

const SOURCE = source('GOOGLE_GA', '123456')
const LOGIN = googleLogin('tok')
const Q = { tokensPerDay: { consumed: 1, remaining: 24999 } }
const P: Ga4LiveParams = { startDate: '2026-11-01', endDate: '2026-11-30', metrics: ['sessions'], dimensions: ['sessionSource'], limit: 100, offset: 0 }

beforeEach(() => {
  googleJson.mockReset()
  noteGa4Quota.mockReset()
  acquireGa4Property.mockReset().mockResolvedValue(undefined)
})

it('ga4LiveRequest builds metrics, dimensions, a string filter, a metric orderBy and paging', () => {
  expect(ga4LiveRequest({ startDate: '2026-11-01', endDate: '2026-11-30', metrics: ['sessions'], dimensions: ['sessionSource'], filter: { dimension: 'country', matchType: 'EXACT', value: 'United States' }, orderBy: { field: 'sessions', desc: true }, limit: 50, offset: 100 }))
    .toEqual({ dateRanges: [{ startDate: '2026-11-01', endDate: '2026-11-30' }], metrics: [{ name: 'sessions' }], dimensions: [{ name: 'sessionSource' }], dimensionFilter: { filter: { fieldName: 'country', stringFilter: { matchType: 'EXACT', value: 'United States' } } }, orderBys: [{ metric: { metricName: 'sessions' }, desc: true }], limit: 50, offset: 100, returnPropertyQuota: true })
})
it('ga4LiveRequest orders by the first metric descending by default', () => {
  expect(ga4LiveRequest(P).orderBys).toEqual([{ metric: { metricName: 'sessions' }, desc: true }])
  expect(ga4LiveRequest(P)).not.toHaveProperty('dimensionFilter')
})
it('ga4LiveRequest orders by a dimension when the field is one', () => {
  expect(ga4LiveRequest({ ...P, orderBy: { field: 'sessionSource', desc: false } }).orderBys).toEqual([{ dimension: { dimensionName: 'sessionSource' }, desc: false }])
})
it('ga4LiveReport maps rows, rowCount and flags, and notes the property quota', async () => {
  googleJson.mockResolvedValue({ dimensionHeaders: [{ name: 'sessionSource' }], metricHeaders: [{ name: 'sessions' }], rows: [{ dimensionValues: [{ value: 'google' }], metricValues: [{ value: '42' }] }], rowCount: 1, metadata: { subjectToThresholding: true }, propertyQuota: Q })
  expect(await ga4LiveReport(SOURCE, LOGIN, P)).toEqual({ rows: [{ sessionSource: 'google', sessions: 42 }], rowCount: 1, sampled: false, thresholded: true })
  expect(noteGa4Quota).toHaveBeenCalledWith(SOURCE.externalId, Q)
  expect(acquireGa4Property).toHaveBeenCalledWith(SOURCE.externalId)
})
it('ga4LiveReport keeps numeric-looking dimensions as strings and flags sampling', async () => {
  googleJson.mockResolvedValue({ dimensionHeaders: [{ name: 'year' }], metricHeaders: [{ name: 'bounceRate' }], rows: [{ dimensionValues: [{ value: '2026' }], metricValues: [{ value: '0.4123' }] }], rowCount: 1, metadata: { samplingMetadatas: [{}] } })
  expect(await ga4LiveReport(SOURCE, LOGIN, { ...P, dimensions: ['year'], metrics: ['bounceRate'] })).toEqual({ rows: [{ year: '2026', bounceRate: 0.4123 }], rowCount: 1, sampled: true, thresholded: false })
})
it('ga4LiveReport returns no rows for an empty answer and throws on an unexpected shape', async () => {
  googleJson.mockResolvedValue({ metricHeaders: [{ name: 'sessions' }], rowCount: 0 })
  expect(await ga4LiveReport(SOURCE, LOGIN, P)).toMatchObject({ rows: [], rowCount: 0 })
  googleJson.mockResolvedValue({})
  await expect(ga4LiveReport(SOURCE, LOGIN, P)).rejects.toThrow()
})
