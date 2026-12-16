/**
 * @jest-environment node
 */
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: {} }))
const tenantCalls: { agencyId: string; where: unknown }[] = []
jest.mock('@/lib/tenant/db', () => ({
  tenantDb: (agencyId: string) => ({
    clientDataSourceId: {
      findMany: (args: { where: unknown }) => {
        tenantCalls.push({ agencyId, where: args.where })
        return Promise.resolve([{ analyticsKey: 7, service: 'GOOGLE_GSC', externalId: 'sc-domain:a.test', timeZone: 'UTC', currency: null, active: true, linkStatus: null }])
      },
    },
  }),
}))
import { parseDateRange, loginRefusal, clientSources, pickSource } from '../mcp/live-kit'
import { ClientLoginError } from '@/lib/platform/client-login'
import { AgencyConnectionError } from '@/lib/agencies/connections'
import { SourceAccessError, FetchQuotaError, type SourceRow } from '@/lib/analytics-store/fetch/types'
import { Ga4QuotaExhaustedError } from '@/lib/analytics-store/fetch/rate-limit'

const today = new Date('2026-12-10T12:00:00Z')
const src = (kind: SourceRow['kind'], externalId: string): SourceRow => ({ sourceId: 1, clientAccountId: 'cB1', agencyId: 'agB', kind, externalId, timeZone: null, currency: null, active: true, linkStatus: null })
const gscA = src('GOOGLE_GSC', 'sc-domain:a.test')
const gscB = src('GOOGLE_GSC', 'https://b.test/')

it('parseDateRange accepts a valid range', () => expect(parseDateRange('2026-11-01', '2026-11-30', { maxDays: 486, today })).toEqual({ startDate: '2026-11-01', endDate: '2026-11-30' }))
it('parseDateRange refuses reversed, future, too long and malformed', () => {
  expect(parseDateRange('2026-11-30', '2026-11-01', { maxDays: 486, today })).toEqual({ error: 'The start date must be on or before the end date.' })
  expect(parseDateRange('2026-12-01', '2026-12-12', { maxDays: 486, today })).toEqual({ error: "The end date can't be in the future." })
  expect(parseDateRange('2024-01-01', '2026-11-30', { maxDays: 486, today })).toEqual({ error: 'The range can be at most 486 days.' })
  expect(parseDateRange('2026-11-1', '2026-11-30', { maxDays: 486, today })).toEqual({ error: 'Dates must be YYYY-MM-DD.' })
  expect(parseDateRange('2026-02-30', '2026-03-01', { maxDays: 486, today })).toEqual({ error: 'Dates must be YYYY-MM-DD.' })
})
it('parseDateRange refuses a date whose month or day is out of range instead of throwing', () => {
  for (const [a, b] of [['2026-13-01', '2026-11-30'], ['2026-11-01', '2026-00-10'], ['2026-11-00', '2026-11-30'], ['2026-11-01', '2026-11-32']]) {
    expect(parseDateRange(a, b, { maxDays: 486, today })).toEqual({ error: 'Dates must be YYYY-MM-DD.' })
  }
})
it('loginRefusal maps resolver errors to readable text', () => {
  expect(loginRefusal('GOOGLE_GBP', new ClientLoginError('feature_off', 'GOOGLE_GBP'))).toBe('Business Profile is off for this agency.')
  expect(loginRefusal('GOOGLE_GSC', new ClientLoginError('feature_off', 'GOOGLE_GSC'))).toBe('Analytics is off for this agency.')
  expect(loginRefusal('GOOGLE_GA', new ClientLoginError('not_connected', 'GOOGLE_GA'))).toBe("Google Analytics isn't connected for this client yet.")
  expect(loginRefusal('GOOGLE_GSC', new ClientLoginError('broken', 'GOOGLE_GSC', 'AGENCY'))).toBe('The Search Console login for this client needs to be reconnected.')
  expect(loginRefusal('GOOGLE_GBP', new AgencyConnectionError('GOOGLE_GBP', null))).toBe('The Business Profile login for this client needs to be reconnected.')
  expect(loginRefusal('GOOGLE_GSC', new SourceAccessError('GOOGLE_GSC', '403'))).toBe("The connected login can't read this client's Search Console. Check its access.")
  expect(loginRefusal('GOOGLE_GA', new FetchQuotaError('ga4', new Date(), 'x'))).toBe('Google Analytics is busy right now. Try again later.')
  expect(loginRefusal('GOOGLE_GA', new Ga4QuotaExhaustedError('123', new Date(), 'hourly'))).toBe('Google Analytics is busy right now. Try again later.')
  expect(loginRefusal('GOOGLE_GA', new Error('boom'))).toBeNull()
})
it('clientSources reads through tenantDb(agencyId), active unreleased rows of that client only', async () => {
  const rows = await clientSources('agB', 'cB1', 'GOOGLE_GSC')
  expect(tenantCalls[0]).toEqual({ agencyId: 'agB', where: { service: 'GOOGLE_GSC', active: true, releasedAt: null, dataSource: { clientAccountId: 'cB1' } } })
  expect(rows).toEqual([{ sourceId: 7, clientAccountId: 'cB1', agencyId: 'agB', kind: 'GOOGLE_GSC', externalId: 'sc-domain:a.test', timeZone: 'UTC', currency: null, active: true, linkStatus: null }])
})
it("pickSource: first source by default, the named one, or refuses an id that is not the client's", () => {
  expect(pickSource([], 'GOOGLE_GSC', undefined)).toEqual({ error: "Search Console isn't connected for this client yet." })
  expect(pickSource([gscA, gscB], 'GOOGLE_GSC', undefined)).toBe(gscA)
  expect(pickSource([gscA, gscB], 'GOOGLE_GSC', gscB.externalId)).toBe(gscB)
  expect(pickSource([gscA], 'GOOGLE_GSC', 'sc-domain:other.test')).toEqual({ error: "That Search Console site isn't one of this client's." })
})
it('pickSource normalizes ids: properties/123 = 123, bare GBP id = locations/<id>', () => {
  const ga = src('GOOGLE_GA', '123')
  const gbp = src('GOOGLE_GBP', '555')
  expect(pickSource([ga], 'GOOGLE_GA', 'properties/123')).toBe(ga)
  expect(pickSource([gbp], 'GOOGLE_GBP', 'locations/555')).toBe(gbp)
  expect(pickSource([gbp], 'GOOGLE_GBP', '555')).toBe(gbp)
  expect(pickSource([ga], 'GOOGLE_GA', '999')).toEqual({ error: "That Google Analytics property isn't one of this client's." })
})
