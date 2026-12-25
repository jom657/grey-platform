/**
 * @jest-environment node
 */
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: {} }))

// Two agencies: agency A (agA) owns cA1 (one Ads account) and cA2 (two); agency B owns cB1 (none).
const CLIENTS = [
  { id: 'cA1', agencyId: 'agA' },
  { id: 'cA2', agencyId: 'agA' },
  { id: 'cB1', agencyId: 'agB' },
]
const ADS: Record<string, string[]> = { cA1: ['1234567890'], cA2: ['1234567890', '9998887776'] }
jest.mock('@/lib/tenant/db', () => ({
  tenantDb: (agencyId: string) => ({
    clientAccount: {
      findFirst: (args: { where: { id: string } }) => Promise.resolve(CLIENTS.find((r) => r.agencyId === agencyId && r.id === args.where.id) ?? null),
    },
    clientDataSourceId: {
      findMany: (args: { where: { service: string; dataSource: { clientAccountId: string } } }) =>
        Promise.resolve(
          (args.where.service === 'GOOGLE_ADS' ? (ADS[args.where.dataSource.clientAccountId] ?? []) : []).map((externalId) => ({
            analyticsKey: 1, service: 'GOOGLE_ADS', externalId, timeZone: 'America/Boise', currency: 'USD', active: true, linkStatus: 'ACTIVE',
          })),
        ),
    },
  }),
}))

const resolveFetchLogin = jest.fn()
jest.mock('@/lib/analytics-store/fetch/login', () => ({ resolveFetchLogin: (...a: unknown[]) => resolveFetchLogin(...a) }))
const adsSearch = jest.fn()
jest.mock('@/lib/analytics-store/fetch/ads-http', () => ({ adsSearch: (...a: unknown[]) => adsSearch(...a) }))

import { registerAgentAdsTools } from '../mcp/ads-tools'
import { CLIENT_SCOPE_REFUSAL, type RunContext } from '../run-context'
import { ClientLoginError } from '@/lib/platform/client-login'
import { FetchHttpError } from '@/lib/analytics-store/fetch/types'
import { AdsQuotaPausedError } from '@/lib/lsa/ads-api'

type Result = { content: { type: string; text?: string; resource?: { uri: string; blob: string } }[]; isError?: boolean }
type Handler = (args: Record<string, unknown>) => Promise<Result>

function tool(agencyId: string, clientAccountId: string | null = null): Handler {
  const handlers: Record<string, Handler> = {}
  const ctx: RunContext = {
    token: { agencyId, clientAccountId, chatId: 'c', agentKey: 'assistant', access: 'AGENCY', exp: Date.now() + 60000 },
    agency: { id: agencyId, kind: 'WHITE_LABEL', name: 'N' },
  }
  registerAgentAdsTools({ tool: (n: string, _d: string, _s: unknown, h: Handler) => { handlers[n] = h } } as never, ctx)
  return handlers.ads_report
}

const text = (r: Result) => (r.content[0].text ?? '').replace(/^Error: /, '')
const json = (r: Result) => JSON.parse(text(r))
const base = { report: 'campaigns', startDate: '2026-11-01', endDate: '2026-11-30', limit: 100 }

beforeEach(() => {
  jest.clearAllMocks()
  resolveFetchLogin.mockResolvedValue({ kind: 'AGENCY', accessToken: 'x' })
  adsSearch.mockResolvedValue([])
})

describe('ads_report', () => {
  it("agency B can't read agency A's client by id (same text as a missing client)", async () => {
    const r = await tool('agB')({ ...base, clientAccountId: 'cA1' })
    expect(r.isError).toBe(true)
    expect(text(r)).toBe(CLIENT_SCOPE_REFUSAL)
    expect(adsSearch).not.toHaveBeenCalled()
  })

  it('a client-level token only reaches its own client', async () => {
    const r = await tool('agA', 'cA1')({ ...base, clientAccountId: 'cA2' })
    expect(text(r)).toBe(CLIENT_SCOPE_REFUSAL)
  })

  it('no Ads account: says so, no call', async () => {
    const r = await tool('agB')({ ...base, clientAccountId: 'cB1' })
    expect(text(r)).toBe("Google Ads isn't connected for this client yet.")
    expect(adsSearch).not.toHaveBeenCalled()
  })

  it("refuses an account that isn't the client's", async () => {
    const r = await tool('agA')({ ...base, clientAccountId: 'cA1', customerId: '555-555-5555' })
    expect(text(r)).toBe("That Google Ads account isn't one of this client's.")
  })

  it('reads the named account and returns flat rows with money and currency', async () => {
    adsSearch.mockResolvedValue([
      { campaign: { id: '1', name: 'Search', advertisingChannelType: 'SEARCH' }, metrics: { costMicros: '3576980000', clicks: '210', conversions: 14 } },
      { campaign: { id: '2', name: 'LSA', advertisingChannelType: 'LOCAL_SERVICES' }, metrics: { costMicros: '942240000', clicks: '0', conversions: 0 } },
    ])
    const r = await tool('agA')({ ...base, clientAccountId: 'cA2', customerId: '999-888-7776' })
    expect(r.isError).toBeFalsy()
    const out = json(r)
    expect(out).toMatchObject({ account: '9998887776', currency: 'USD', report: 'campaigns' })
    expect(out.rows[0]).toMatchObject({ 'campaign.name': 'Search', 'metrics.cost': 3576.98, 'metrics.clicks': 210 })
    expect(out.rows[1]).toMatchObject({ 'campaign.advertising_channel_type': 'LOCAL_SERVICES', 'metrics.cost': 942.24 })
    const [, customer, query] = adsSearch.mock.calls[0]
    expect(customer).toBe('9998887776')
    expect(query).toMatch(/FROM campaign[\s\S]*LIMIT 100$/)
  })

  it('exportCsv saves a CSV file and asks for up to 10,000 rows', async () => {
    adsSearch.mockResolvedValue([{ searchTermView: { searchTerm: 'plumber near me' }, metrics: { costMicros: '12500000', clicks: '3' } }])
    const r = await tool('agA')({ ...base, report: 'search_terms', clientAccountId: 'cA1', exportCsv: true })
    expect(text(r)).toMatch(/1 rows for account 1234567890.*Saved as CSV in \.\/in\//)
    const file = r.content.find((c) => c.type === 'resource')!
    expect(file.resource!.uri).toBe('agent-file:///google-ads-search-terms-2026-11-01-to-2026-11-30.csv')
    const csv = Buffer.from(file.resource!.blob, 'base64').toString('utf8')
    expect(csv).toContain('search_term_view.search_term')
    expect(csv).toContain('plumber near me')
    expect(adsSearch.mock.calls[0][2]).toMatch(/LIMIT 10000$/)
  })

  it('change history older than 30 days is refused before any call', async () => {
    const r = await tool('agA')({ ...base, report: 'change_history', clientAccountId: 'cA1', startDate: '2026-01-01', endDate: '2026-01-31' })
    expect(text(r)).toMatch(/last 30 days only/)
    expect(adsSearch).not.toHaveBeenCalled()
  })

  it('bad dates are refused', async () => {
    const r = await tool('agA')({ ...base, clientAccountId: 'cA1', startDate: '2026-11-30', endDate: '2026-11-01' })
    expect(text(r)).toBe('The start date must be on or before the end date.')
  })

  it('login problems come back as readable text (grey link not accepted, reconnect, busy)', async () => {
    resolveFetchLogin.mockRejectedValueOnce(new ClientLoginError('not_connected', 'GOOGLE_ADS', 'GREY'))
    expect(text(await tool('agA')({ ...base, clientAccountId: 'cA1' }))).toBe("Google Ads isn't connected for this client yet.")

    resolveFetchLogin.mockRejectedValueOnce(new ClientLoginError('broken', 'GOOGLE_ADS', 'AGENCY'))
    expect(text(await tool('agA')({ ...base, clientAccountId: 'cA1' }))).toBe('The Google Ads login for this client needs to be reconnected.')

    adsSearch.mockRejectedValueOnce(new AdsQuotaPausedError(new Date(Date.now() + 60000)))
    expect(text(await tool('agA')({ ...base, clientAccountId: 'cA1' }))).toBe('Google Ads is busy right now. Try again later.')
  })

  it("Google's 400 reason is passed, cut short", async () => {
    adsSearch.mockRejectedValueOnce(new FetchHttpError(400, 'Google Ads', JSON.stringify({ error: { message: 'Unrecognized field' } })))
    const r = await tool('agA')({ ...base, clientAccountId: 'cA1' })
    expect(text(r)).toMatch(/^Google Ads rejected the report/)
  })
})
