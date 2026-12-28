/**
 * @jest-environment node
 */
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: {} }))

const CLIENTS = [
  { id: 'cM1', agencyId: 'agency_magnet', website: 'https://m.test', businessName: 'M' },
  { id: 'cB1', agencyId: 'agB', website: 'https://acme-roofing.test', businessName: 'Acme Roofing' },
]
jest.mock('@/lib/tenant/db', () => ({
  tenantDb: (agencyId: string) => ({
    clientAccount: {
      findFirst: (args: { where: { id: string } }) => Promise.resolve(CLIENTS.find((r) => r.agencyId === agencyId && r.id === args.where.id) ?? null),
    },
  }),
}))

const reserveDataSpend = jest.fn()
const settleDataSpend = jest.fn()
jest.mock('@/lib/agency-agents/data-spend', () => ({
  ...jest.requireActual('@/lib/agency-agents/data-spend'),
  reserveDataSpend: (...a: unknown[]) => reserveDataSpend(...a),
  settleDataSpend: (...a: unknown[]) => settleDataSpend(...a),
}))
const configured = jest.fn()
jest.mock('@/lib/dataforseo/client', () => ({ isDataForSeoConfigured: () => configured() }))
const searchVolume = jest.fn()
const relatedKeywords = jest.fn()
jest.mock('@/lib/dataforseo/keywords', () => ({
  ...jest.requireActual('@/lib/dataforseo/keywords'),
  searchVolume: (...a: unknown[]) => searchVolume(...a),
  relatedKeywords: (...a: unknown[]) => relatedKeywords(...a),
}))
const organicSerp = jest.fn()
const mapsSerp = jest.fn()
jest.mock('@/lib/dataforseo/serp-check', () => ({
  ...jest.requireActual('@/lib/dataforseo/serp-check'),
  organicSerp: (...a: unknown[]) => organicSerp(...a),
  mapsSerp: (...a: unknown[]) => mapsSerp(...a),
}))

import { KEYWORD_DATA_FAILED, KEYWORD_DATA_OFF, IDEAS_LOCATION_NOT_RECOGNISED, LOCATION_NOT_RECOGNISED, registerAgentKeywordTools, resetKeywordCacheForTests } from '../mcp/keyword-tools'
import { DATA_CAP_REACHED } from '../data-spend'
import { CLIENT_SCOPE_REFUSAL, type RunContext } from '../run-context'
import { KEYWORD_VOLUME_EST_USD, relatedKeywordsEstimate, type KeywordRow } from '@/lib/dataforseo/keywords'
import { serpEstimate } from '@/lib/dataforseo/serp-check'
import { MAX_INLINE_CHARS } from '../mcp/tool-kit'

type Block = { type?: string; text?: string; resource?: { uri: string; blob: string } }
type Result = { content: Block[]; isError?: boolean }
type Handler = (args: Record<string, unknown>) => Promise<Result>
const descriptions: string[] = []
function setup(agencyId: string, clientAccountId: string | null, access: RunContext['token']['access'] = 'AGENCY') {
  const handlers: Record<string, Handler> = {}
  const ctx: RunContext = {
    token: { agencyId, clientAccountId, chatId: 'c', agentKey: 'assistant', access, exp: Date.now() + 60000 },
    agency: { id: agencyId, kind: agencyId === 'agency_magnet' ? 'HOUSE' : 'WHITE_LABEL', name: 'N' },
  }
  registerAgentKeywordTools({ tool: (n: string, d: string, _s: unknown, h: Handler) => { handlers[n] = h; descriptions.push(d) } } as never, ctx)
  return handlers
}
const text = (r: Result) => r.content[0].text as string
const body = (r: Result) => JSON.parse(text(r))
const row = (keyword: string, v = 100): KeywordRow => ({ keyword, searchVolume: v, cpc: 1, competition: 0.1, competitionLevel: 'LOW', monthly: [] })
const ROWS = [row('a')]
const call = (a: Record<string, unknown> = {}) => setup('agB', null).keyword_data({ clientAccountId: 'cB1', mode: 'volume', keywords: ['a'], ...a })
const item = (domain: string, position: number) => ({ position, type: 'organic', title: domain, domain, url: `https://${domain}/`, rating: null, reviewsCount: null })

beforeEach(() => {
  for (const m of [reserveDataSpend, settleDataSpend, configured, searchVolume, relatedKeywords, organicSerp, mapsSerp]) m.mockReset()
  resetKeywordCacheForTests()
  descriptions.length = 0
  configured.mockReturnValue(true)
  reserveDataSpend.mockResolvedValue({ ok: true, month: '2026-12' })
  settleDataSpend.mockResolvedValue(undefined)
  searchVolume.mockResolvedValue({ rows: ROWS, costUsd: 0.05 })
  relatedKeywords.mockResolvedValue({ rows: ROWS, costUsd: 0.01 })
  organicSerp.mockResolvedValue({ items: [item('acme-roofing.test', 3)], costUsd: 0.004 })
  mapsSerp.mockResolvedValue({ items: [], costUsd: 0.002 })
})

describe('keyword_data', () => {
  it('agency B token is refused agency A client by id, with no reservation and no paid call', async () => {
    const r = await setup('agB', null).keyword_data({ clientAccountId: 'cM1', mode: 'volume', keywords: ['a'] })
    expect(text(r)).toBe(`Error: ${CLIENT_SCOPE_REFUSAL}`)
    expect(reserveDataSpend).not.toHaveBeenCalled()
    expect(searchVolume).not.toHaveBeenCalled()
  })
  it('scope is checked before argument checks', async () => {
    const r = await setup('agB', null).keyword_data({ clientAccountId: 'cM1', mode: 'volume' })
    expect(text(r)).toBe(`Error: ${CLIENT_SCOPE_REFUSAL}`)
  })
  it('not configured: off text, nothing reserved', async () => {
    configured.mockReturnValue(false)
    expect(text(await call())).toBe(`Error: ${KEYWORD_DATA_OFF}`)
    expect(reserveDataSpend).not.toHaveBeenCalled()
  })
  it('cap reached: refused before the paid call', async () => {
    reserveDataSpend.mockResolvedValue({ ok: false, error: DATA_CAP_REACHED })
    expect(text(await call())).toBe(`Error: ${DATA_CAP_REACHED}`)
    expect(searchVolume).not.toHaveBeenCalled()
    expect(settleDataSpend).not.toHaveBeenCalled()
  })
  it('reserves the estimate, then settles the real cost on the same month', async () => {
    await call()
    expect(reserveDataSpend).toHaveBeenCalledWith('agB', 'AGENCY', KEYWORD_VOLUME_EST_USD)
    expect(settleDataSpend).toHaveBeenCalledWith('agB', 'AGENCY', KEYWORD_VOLUME_EST_USD, 0.05, '2026-12')
  })
  it('ideas reserve the related-keywords estimate and slice to limit', async () => {
    relatedKeywords.mockResolvedValue({ rows: [row('a'), row('b'), row('c')], costUsd: null })
    const b = body(await call({ mode: 'ideas', seed: 'roofer', limit: 2 }))
    expect(reserveDataSpend).toHaveBeenCalledWith('agB', 'AGENCY', relatedKeywordsEstimate(100))
    expect(relatedKeywords.mock.calls[0][0]).toMatchObject({ seed: 'roofer', limit: 100 })
    expect(b.keywords).toHaveLength(2)
    expect(settleDataSpend).toHaveBeenCalledWith('agB', 'AGENCY', relatedKeywordsEstimate(100), relatedKeywordsEstimate(100), '2026-12')
  })
  it('the ideas estimate for 100 items is 0.024', () => {
    expect(relatedKeywordsEstimate(100)).toBeCloseTo(0.024, 6)
    expect(KEYWORD_VOLUME_EST_USD).toBe(0.09)
  })
  it('no cost in the response settles the estimate', async () => {
    searchVolume.mockResolvedValue({ rows: ROWS, costUsd: null })
    await call()
    expect(settleDataSpend).toHaveBeenCalledWith('agB', 'AGENCY', KEYWORD_VOLUME_EST_USD, KEYWORD_VOLUME_EST_USD, '2026-12')
  })
  it('a provider error refunds and returns the neutral text', async () => {
    searchVolume.mockRejectedValue(new Error('DataForSEO /v3/... → 40100: auth'))
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {})
    const t = text(await call())
    spy.mockRestore()
    expect(t).toBe(`Error: ${KEYWORD_DATA_FAILED}`)
    expect(settleDataSpend).toHaveBeenCalledWith('agB', 'AGENCY', KEYWORD_VOLUME_EST_USD, 0, '2026-12')
  })
  it('a rejected location refunds and explains the format, without the vendor text', async () => {
    searchVolume.mockRejectedValue(new Error("DataForSEO /v3/x → 40501: Invalid Field: 'location_name'. Secret vendor words"))
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {})
    const t = text(await call({ locationName: 'Austin' }))
    spy.mockRestore()
    expect(t).toBe(`Error: ${LOCATION_NOT_RECOGNISED}`)
    expect(t).toMatch(/Austin,Texas,United States/)
    expect(t).not.toMatch(/vendor|40501/i)
    expect(settleDataSpend).toHaveBeenCalledWith('agB', 'AGENCY', KEYWORD_VOLUME_EST_USD, 0, '2026-12')
  })
  it('ideas mode rejection asks for a country only, refunds, and hides the vendor text', async () => {
    relatedKeywords.mockRejectedValue(new Error("DataForSEO /v3/labs → 40501: Invalid Field: 'location_name'. vendor words"))
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {})
    const t = text(await call({ mode: 'ideas', seed: 'roofing', keywords: undefined, locationName: 'Austin,Texas,United States' }))
    spy.mockRestore()
    expect(t).toBe(`Error: ${IDEAS_LOCATION_NOT_RECOGNISED}`)
    expect(t).not.toMatch(/City,Region|vendor|40501/)
    expect(settleDataSpend).toHaveBeenCalledWith('agB', 'AGENCY', relatedKeywordsEstimate(100), 0, '2026-12')
  })
  it('the description says volume takes a city form and ideas a country only', () => {
    setup('agB', null)
    const d = descriptions.find((x) => /Keyword search volume/.test(x))!
    expect(d).toMatch(/volume takes locationName as "City,Region,Country".*Austin,Texas,United States/)
    expect(d).toMatch(/ideas takes a country only.*"United States"/)
  })
  it('a timeout keeps the estimate', async () => {
    searchVolume.mockRejectedValue(Object.assign(new Error('t'), { name: 'TimeoutError' }))
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {})
    await call()
    spy.mockRestore()
    expect(settleDataSpend).toHaveBeenCalledWith('agB', 'AGENCY', KEYWORD_VOLUME_EST_USD, KEYWORD_VOLUME_EST_USD, '2026-12')
  })
  it('the same call again is cached: no reservation, no paid call', async () => {
    const first = body(await call())
    const second = body(await call({ keywords: ['A '] }))
    expect(first.cached).toBe(false)
    expect(second.cached).toBe(true)
    expect(searchVolume).toHaveBeenCalledTimes(1)
    expect(reserveDataSpend).toHaveBeenCalledTimes(1)
  })
  it('CSV after inline is paid once', async () => {
    await call()
    const r = await call({ exportCsv: true })
    expect(searchVolume).toHaveBeenCalledTimes(1)
    expect(r.content.some((c) => c.resource?.uri === 'agent-file:///keyword-data-volume.csv')).toBe(true)
  })
  it('the cache never crosses agencies', async () => {
    await setup('agB', null).keyword_data({ clientAccountId: 'cB1', mode: 'volume', keywords: ['a'] })
    await setup('agency_magnet', null).keyword_data({ clientAccountId: 'cM1', mode: 'volume', keywords: ['a'] })
    expect(searchVolume).toHaveBeenCalledTimes(2)
  })
  it('volume needs keywords, ideas needs a seed', async () => {
    expect(text(await call({ keywords: undefined }))).toMatch(/needs keywords/)
    expect(text(await call({ mode: 'ideas' }))).toMatch(/needs a seed/)
    expect(reserveDataSpend).not.toHaveBeenCalled()
  })
  it('an oversized result becomes a CSV with a summary first, bounded inline', async () => {
    searchVolume.mockResolvedValue({ rows: Array.from({ length: 3000 }, (_, i) => row(`keyword number ${i}`)), costUsd: 0.05 })
    const r = await call()
    expect(r.content[0].text).toMatch(/Saved as CSV/)
    expect(r.content.some((c) => c.resource)).toBe(true)
    for (const c of r.content) if (c.type === 'text') expect((c.text as string).length).toBeLessThanOrEqual(MAX_INLINE_CHARS)
  })
  it('keeps real UTF-8 in the CSV', async () => {
    searchVolume.mockResolvedValue({ rows: [row('café plumbing')], costUsd: 0.05 })
    const r = await call({ exportCsv: true })
    const blob = r.content.find((c) => c.resource)!.resource!.blob
    expect(Buffer.from(blob, 'base64').toString('utf8')).toContain('café plumbing')
  })
})

describe('serp_check', () => {
  const serp = (a: Record<string, unknown> = {}) => setup('agB', null).serp_check({ clientAccountId: 'cB1', keyword: 'roofer austin', ...a })
  it('agency B token is refused agency A client, no spend', async () => {
    const r = await setup('agB', null).serp_check({ clientAccountId: 'cM1', keyword: 'k' })
    expect(text(r)).toBe(`Error: ${CLIENT_SCOPE_REFUSAL}`)
    expect(reserveDataSpend).not.toHaveBeenCalled()
  })
  it('lat without lng, and a coordinate on organic, are refused before anything', async () => {
    expect(text(await serp({ type: 'maps', lat: 1 }))).toMatch(/lat and lng/)
    expect(text(await serp({ lat: 1, lng: 2 }))).toMatch(/only works with type maps/)
    expect(reserveDataSpend).not.toHaveBeenCalled()
  })
  it('returns the client match and never a cost', async () => {
    const b = body(await serp())
    expect(b.client).toMatchObject({ position: 3 })
    expect(JSON.stringify(b)).not.toMatch(/cost/i)
    expect(reserveDataSpend).toHaveBeenCalledWith('agB', 'AGENCY', serpEstimate(20))
    expect(settleDataSpend).toHaveBeenCalledWith('agB', 'AGENCY', serpEstimate(20), 0.004, '2026-12')
  })
  it('maps with a point sends the coordinate and defaults to mobile', async () => {
    await serp({ type: 'maps', lat: 30.2, lng: -97.7 })
    expect(mapsSerp.mock.calls[0][0]).toMatchObject({ coordinate: { lat: 30.2, lng: -97.7 }, device: 'mobile' })
  })
  it('is cached for the same client and not across clients/agencies', async () => {
    await serp()
    expect(body(await serp()).cached).toBe(true)
    expect(organicSerp).toHaveBeenCalledTimes(1)
  })
  it('serp_check says the same for a rejected location', async () => {
    organicSerp.mockRejectedValueOnce(new Error("DataForSEO /v3/y → 40501: Invalid Field: 'location_name'."))
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {})
    expect(text(await serp({ locationName: 'Nowhere' }))).toBe(`Error: ${LOCATION_NOT_RECOGNISED}`)
    spy.mockRestore()
    expect(settleDataSpend).toHaveBeenLastCalledWith('agB', 'AGENCY', serpEstimate(20), 0, '2026-12')
  })
  it('a provider error refunds and a timeout keeps', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {})
    organicSerp.mockRejectedValueOnce(new Error('boom'))
    expect(text(await serp())).toBe(`Error: ${KEYWORD_DATA_FAILED}`)
    expect(settleDataSpend).toHaveBeenLastCalledWith('agB', 'AGENCY', serpEstimate(20), 0, '2026-12')
    organicSerp.mockRejectedValueOnce(Object.assign(new Error('t'), { name: 'AbortError' }))
    await serp()
    expect(settleDataSpend).toHaveBeenLastCalledWith('agB', 'AGENCY', serpEstimate(20), serpEstimate(20), '2026-12')
    spy.mockRestore()
  })
  it('bounds the result by MAX_INLINE_CHARS with a marker', async () => {
    organicSerp.mockResolvedValue({ items: Array.from({ length: 100 }, (_, i) => ({ ...item(`d${i}.test`, i + 1), title: 'x'.repeat(2000) })), costUsd: 0.01 })
    const r = await serp({ depth: 100 })
    expect(text(r).length).toBeLessThanOrEqual(MAX_INLINE_CHARS)
    expect(body(r).truncated).toBeDefined()
  })
})

it("a TEAM run's paid calls are reserved and settled at its own level", async () => {
  const h = setup('agB', null, 'TEAM')
  await h.keyword_data({ clientAccountId: 'cB1', mode: 'volume', keywords: ['a'] })
  await h.keyword_data({ clientAccountId: 'cB1', mode: 'ideas', seed: 'roofer' })
  await h.serp_check({ clientAccountId: 'cB1', keyword: 'roofer austin' })
  expect(reserveDataSpend.mock.calls.map((c) => c[1])).toEqual(['TEAM', 'TEAM', 'TEAM'])
  expect(settleDataSpend.mock.calls.map((c) => c[1])).toEqual(['TEAM', 'TEAM', 'TEAM'])
})

it('no vendor or house names in descriptions or errors', () => {
  setup('agB', null)
  for (const t of [...descriptions, KEYWORD_DATA_OFF, KEYWORD_DATA_FAILED, DATA_CAP_REACHED]) expect(t).not.toMatch(/dataforseo|seo utils|magnet|sonic/i)
})
