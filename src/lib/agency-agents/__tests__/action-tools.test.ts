/**
 * @jest-environment node
 */
const agencyFindUnique = jest.fn()
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: { agency: { findUnique: (...a: unknown[]) => agencyFindUnique(...a) } } }))

type Row = { id: string; agencyId: string }
const CLIENTS: Row[] = [
  { id: 'cA1', agencyId: 'agA' },
  { id: 'cA2', agencyId: 'agA' },
  { id: 'cB1', agencyId: 'agB' },
]
const REVIEWS = [{ reviewId: 'revA', clientAccountId: 'cA1' }]
const writes: { agencyId: string; data: Record<string, unknown> }[] = []
const countArgs: Record<string, unknown>[] = []
/** Unlinked actions of the run in progress, by level. */
let existing = { AGENCY: 0, TEAM: 0 }
let chatAccess = 'AGENCY'
let running: { startedAt: Date | null } | null = { startedAt: new Date('2026-12-10T10:00:00Z') }
const SOURCES: Record<string, string[]> = { cA1: ['123'], cA2: ['123', '456'] }
let openProfileUpdate: { id: string; access: string } | null = null
const openArgs: Record<string, unknown>[] = []
jest.mock('@/lib/tenant/db', () => ({
  tenantDb: (agencyId: string) => ({
    clientAccount: {
      findFirst: (args: { where: Record<string, unknown> }) =>
        Promise.resolve(CLIENTS.find((r) => r.agencyId === agencyId && r.id === args.where.id) ?? null),
    },
    gbpReviewRecord: {
      findFirst: (args: { where: { reviewId: string; clientAccountId: string } }) =>
        Promise.resolve(
          REVIEWS.find((r) => r.reviewId === args.where.reviewId && r.clientAccountId === args.where.clientAccountId) ?? null,
        ),
    },
    agentChatMessage: {
      findFirst: (args: { where: { chat?: { access?: string } } }) =>
        Promise.resolve(!args.where.chat?.access || args.where.chat.access === chatAccess ? running : null),
    },
    agentDeliverable: {
      create: (args: { data: Record<string, unknown> }) => {
        writes.push({ agencyId, data: args.data })
        return Promise.resolve({ id: 'del1' })
      },
    },
    clientDataSourceId: {
      findMany: (args: { where: { dataSource: { clientAccountId: string } } }) =>
        Promise.resolve(
          (SOURCES[args.where.dataSource.clientAccountId] ?? []).map((externalId) => ({
            analyticsKey: `k${externalId}`, service: 'GOOGLE_GBP', externalId, timeZone: null, currency: null, active: true, linkStatus: null,
          })),
        ),
    },
    agentProposal: {
      findFirst: (args: Record<string, unknown>) => {
        openArgs.push(args)
        const { access } = args.where as { access?: string }
        return Promise.resolve(openProfileUpdate && (!access || access === openProfileUpdate.access) ? openProfileUpdate : null)
      },
      count: (args: Record<string, unknown>) => {
        countArgs.push(args)
        return Promise.resolve((args.where as { access?: string }).access === 'AGENCY' ? existing.AGENCY : existing.AGENCY + existing.TEAM)
      },
      create: (args: { data: Record<string, unknown> }) => {
        writes.push({ agencyId, data: args.data })
        return Promise.resolve({ id: 'act1' })
      },
    },
  }),
}))
const features = jest.fn()
jest.mock('@/lib/agencies/features', () => ({
  agencyFeatures: (...a: unknown[]) => features(...a),
  agencyHasFeature: (a: { features: string[] }, f: string) => a.features.includes(f),
}))
const mockLive = jest.fn()
// Every module that could touch a provider is replaced by a proxy that records any use.
const mockLiveModule = () => new Proxy({}, { get: (_t, k) => (k === '__esModule' ? true : mockLive) })
// The Business Profile helpers: every use is recorded in gbpCalls; reads answer from gbpImpl.
const gbpCalls: { name: string; args: unknown[] }[] = []
const gbpImpl: Record<string, (...a: unknown[]) => unknown> = {}
jest.mock('@/lib/gbp/api', () =>
  new Proxy(
    {},
    {
      get: (_t, k) =>
        k === '__esModule'
          ? true
          : (...a: unknown[]) => {
              gbpCalls.push({ name: String(k), args: a })
              const impl = gbpImpl[String(k)]
              return impl ? impl(...a) : Promise.reject(new Error(`unexpected ${String(k)}`))
            },
    },
  ),
)
jest.mock('@/lib/gbp/post-actions', () => mockLiveModule())
jest.mock('@/lib/gbp/reply-actions', () => mockLiveModule())
jest.mock('@/lib/social/connection', () => mockLiveModule())
jest.mock('@/lib/wordpress/client', () => mockLiveModule())
jest.mock('@/lib/google-drive', () => mockLiveModule())

const seoFixDraftErrors = jest.fn()
jest.mock('@/lib/seo-autopilot/fix-actions', () => ({ seoFixDraftErrors: (...a: unknown[]) => seoFixDraftErrors(...a) }))

import { registerAgentActionTools } from '../mcp/action-tools'
import { registerAgentProposeTools } from '../mcp/propose-tools'
import { CLIENT_SCOPE_REFUSAL, loadRunContext, type RunContext } from '../run-context'

type Result = { content: { text: string }[]; isError?: boolean }
type Handler = (args: Record<string, unknown>) => Promise<Result>
type Access = RunContext['token']['access']
function setup(agencyId: string, access: Access = 'AGENCY') {
  const handlers: Record<string, Handler> = {}
  const ctx: RunContext = {
    token: { agencyId, clientAccountId: null, chatId: 'chat1', agentKey: 'assistant', access, exp: Date.now() + 60000 },
    agency: { id: agencyId, kind: agencyId === 'agA' ? 'HOUSE' : 'WHITE_LABEL', name: 'N' },
  }
  registerAgentActionTools({ tool: (n: string, _d: string, _s: unknown, h: Handler) => { handlers[n] = h } } as never, ctx)
  return handlers.propose_action
}
const body = (r: Result) => JSON.parse(r.content[0].text)

beforeEach(() => {
  writes.length = 0
  countArgs.length = 0
  existing = { AGENCY: 0, TEAM: 0 }
  chatAccess = 'AGENCY'
  running = { startedAt: new Date('2026-12-10T10:00:00Z') }
  features.mockReset().mockResolvedValue(['tool:gbp', 'tool:content', 'tool:agents'])
  mockLive.mockReset()
  seoFixDraftErrors.mockReset().mockResolvedValue([])
  gbpCalls.length = 0
  openArgs.length = 0
  openProfileUpdate = null
  for (const k of Object.keys(gbpImpl)) delete gbpImpl[k]
})

const post = { clientAccountId: 'cA1', kind: 'gbp_post', payload: { body: 'Hello' } }

it("agency B's token is refused agency A's client", async () => {
  const r = await setup('agB')(post)
  expect(r.isError).toBe(true)
  expect(r.content[0].text).toContain(CLIENT_SCOPE_REFUSAL)
  expect(writes).toHaveLength(0)
})

it('bad payload returns the field error', async () => {
  const r = await setup('agA')({ ...post, payload: { body: '' } })
  expect(r.isError).toBe(true)
  expect(r.content[0].text).toContain('Text is required.')
  expect(writes).toHaveLength(0)
})

it('unknown kind is refused', async () => {
  const r = await setup('agA')({ ...post, kind: 'nope' })
  expect(r.isError).toBe(true)
  expect(r.content[0].text).toContain('Kind must be one of')
})

it('feature off refuses', async () => {
  features.mockResolvedValue(['tool:agents'])
  const r = await setup('agA')(post)
  expect(r.isError).toBe(true)
  expect(r.content[0].text).toBe('Error: Business Profile is off for this agency.')
  expect(writes).toHaveLength(0)
})

it('review of another client refused', async () => {
  const h = setup('agA')
  const r = await h({ clientAccountId: 'cA1', kind: 'gbp_review_reply', payload: { reviewId: 'other', text: 'Thanks' } })
  expect(r.isError).toBe(true)
  expect(r.content[0].text).toBe(
    "Error: That review isn't one of this client's synced reviews yet. Try after the next sync.",
  )
  expect(writes).toHaveLength(0)
  const okRes = await h({ clientAccountId: 'cA1', kind: 'gbp_review_reply', payload: { reviewId: 'revA', text: 'Thanks' } })
  expect(okRes.isError).toBeUndefined()
})

it('saves PENDING with actionKind and the parsed payload', async () => {
  const r = await setup('agA')({ ...post, payload: { body: 'Hello', extra: 'stripped' } })
  expect(body(r)).toEqual({ actionId: 'act1', status: 'PENDING', note: 'Staff review this before anything changes.' })
  expect(writes).toHaveLength(1)
  expect(writes[0].data).toEqual({
    kind: 'ACTION',
    actionKind: 'gbp_post',
    payload: { body: 'Hello' },
    chatId: 'chat1',
    agentKey: 'assistant',
    access: 'AGENCY',
    clientAccountId: 'cA1',
  })
})

it('26th action in one run refused, counting only unlinked rows since the reply started', async () => {
  existing.AGENCY = 25
  const r = await setup('agA')(post)
  expect(r.isError).toBe(true)
  expect(r.content[0].text).toContain('Too many actions in one reply.')
  expect(writes).toHaveLength(0)
  expect(countArgs[0]).toEqual({
    where: { chatId: 'chat1', access: 'AGENCY', kind: 'ACTION', messageId: null, createdAt: { gte: new Date('2026-12-10T10:00:00Z') } },
  })
  existing.AGENCY = 24
  expect((await setup('agA')(post)).isError).toBeUndefined()
})

it("the 25 limit counts only what the run can see", async () => {
  existing = { AGENCY: 24, TEAM: 24 }
  expect((await setup('agB')({ ...post, clientAccountId: 'cB1' })).isError).toBeUndefined()
  expect((await setup('agB', 'TEAM')({ ...post, clientAccountId: 'cB1' })).content[0].text).toContain('Too many actions in one reply.')
})

it.each(['AGENCY', 'TEAM'] as const)('the limit starts at the running reply of a %s chat; an AGENCY run never reads one of a TEAM chat', async (access) => {
  chatAccess = access
  const since = () => (countArgs.pop()!.where as { createdAt: { gte: Date } }).createdAt.gte
  await setup('agA', access)(post)
  expect(since()).toEqual(new Date('2026-12-10T10:00:00Z'))
  if (access === 'TEAM') {
    await setup('agA')(post)
    expect(since()).not.toEqual(new Date('2026-12-10T10:00:00Z'))
  }
})

describe('the access level', () => {
  const draft = { clientAccountId: 'cB1', kind: 'wp_draft', payload: { type: 'post', title: 'T', markdown: 'M' } }

  it.each(['AGENCY', 'TEAM'] as const)('an action gets the access of its run token: %s', async (access) => {
    await setup('agB', access)({ ...draft, access: access === 'TEAM' ? 'AGENCY' : 'TEAM' })
    expect(writes.map((w) => w.data.access)).toEqual([access])
  })

  it('a TEAM run on an agency without tool:agents runs, and can save a deliverable, a draft action and a Brain update', async () => {
    features.mockResolvedValue([])
    agencyFindUnique.mockResolvedValue({ id: 'agB', kind: 'WHITE_LABEL', name: 'B', features: [] })
    const token = { agencyId: 'agB', clientAccountId: null, chatId: 'chat1', agentKey: 'assistant' as const, exp: Date.now() + 60000 }
    expect(await loadRunContext({ ...token, access: 'AGENCY' })).toEqual({ error: 'AI agents are off for this agency.', status: 403 })

    const ctx = await loadRunContext({ ...token, access: 'TEAM' })
    if ('error' in ctx) throw new Error(ctx.error)
    const handlers: Record<string, Handler> = {}
    const server = { tool: (n: string, _d: string, _s: unknown, h: Handler) => { handlers[n] = h } } as never
    registerAgentActionTools(server, ctx)
    registerAgentProposeTools(server, ctx)
    expect((await handlers.propose_deliverable({ clientAccountId: 'cB1', kind: 'plan', title: 'T', body: 'B' })).isError).toBeUndefined()
    expect((await handlers.propose_action(draft)).isError).toBeUndefined()
    expect((await handlers.propose_brain_update({ clientAccountId: 'cB1', section: 'voiceTone', mode: 'append', text: 'x', reason: 'y' })).isError).toBeUndefined()
    expect(writes.map((w) => w.data.access)).toEqual(['TEAM', 'TEAM', 'TEAM'])
  })

  it('an AGENCY draft is refused without tool:agents', async () => {
    features.mockResolvedValue([])
    expect((await setup('agB')(draft)).content[0].text).toBe('Error: AI agents are off for this agency.')
    expect(writes).toHaveLength(0)
  })

  it('a TEAM gbp_post is refused when tool:gbp is off', async () => {
    features.mockResolvedValue(['tool:agents'])
    const r = await setup('agB', 'TEAM')({ ...post, clientAccountId: 'cB1' })
    expect(r.content[0].text).toBe('Error: Business Profile is off for this agency.')
    expect(writes).toHaveLength(0)
  })
})

it('with no running reply a recent window is used', async () => {
  running = null
  await setup('agA')(post)
  const gte = (countArgs[0].where as { createdAt: { gte: Date } }).createdAt.gte
  expect(Date.now() - gte.getTime()).toBeGreaterThan(29 * 60_000)
  expect(Date.now() - gte.getTime()).toBeLessThan(31 * 60_000)
})

it('nothing live is called', async () => {
  const h = setup('agA')
  await h(post)
  await h({ clientAccountId: 'cA1', kind: 'social_post', payload: { text: 'Hi', channels: ['facebook'] } })
  await h({ clientAccountId: 'cA1', kind: 'drive_save', payload: { fileName: 'a.txt' } })
  expect(writes).toHaveLength(3)
  expect(mockLive).not.toHaveBeenCalled()
  expect(gbpCalls).toEqual([])
})

describe('seo_fix', () => {
  const seo = {
    type: 'TITLE_META',
    pageUrl: 'https://a.example/heaters',
    title: 'Water heater repair',
    metaDescription: 'Fast repair.',
    altTitle: 'Heater repair',
    altMetaDescription: 'Quick repair.',
    why: 'Missing term.',
  }
  const seoCall = { clientAccountId: 'cA1', kind: 'seo_fix', payload: seo }
  beforeEach(() => features.mockResolvedValue(['tool:seo-fixes']))

  it('seo_fix copy errors go back to the agent', async () => {
    seoFixDraftErrors.mockResolvedValue(['Title has an em or en dash', 'Meta description is 12 characters (120-160)'])
    const r = await setup('agA')(seoCall)
    expect(r.isError).toBe(true)
    expect(r.content[0].text).toBe('Error: Title has an em or en dash; Meta description is 12 characters (120-160)')
    expect(seoFixDraftErrors).toHaveBeenCalledWith('cA1', expect.objectContaining({ type: 'TITLE_META', pageUrl: seo.pageUrl }))
    expect(writes).toHaveLength(0)
  })

  it('a clean seo_fix is saved PENDING', async () => {
    const r = await setup('agA')(seoCall)
    expect(r.isError).toBeUndefined()
    expect(writes).toHaveLength(1)
    expect(writes[0].data).toMatchObject({ actionKind: 'seo_fix', clientAccountId: 'cA1' })
  })

  it("agency B's token never reaches the draft checks for A's client", async () => {
    const r = await setup('agB')(seoCall)
    expect(r.isError).toBe(true)
    expect(seoFixDraftErrors).not.toHaveBeenCalled()
  })
})

describe('gbp_profile_update', () => {
  const ROOFING = 'categories/gcid:roofing_contractor'
  const GUTTER = 'categories/gcid:gutter_cleaning_service'
  const SIDING = 'categories/gcid:siding_contractor'
  const LOC = 'accounts/9/locations/123'
  const LIVE = {
    title: 'Acme Roofing',
    primaryCategory: 'Roofing contractor',
    additionalCategories: ['Gutter cleaning service'],
    primaryCategoryId: ROOFING,
    additionalCategoryIds: [GUTTER],
    regionCode: null,
    languageCode: null,
    services: [
      { kind: 'structured', serviceTypeId: 'job_type_id:roof_repair', name: null, description: null, price: null },
      { kind: 'freeform', categoryId: ROOFING, name: 'Skylights', description: null, price: null },
    ],
    canModifyServiceList: true,
    hasPendingEdits: false,
    regularHours: [{ day: 'MONDAY', open: '08:00', close: '17:00' }],
    specialHours: [],
    description: 'We fix roofs.',
    mapsUri: 'https://maps.google.com/?cid=1',
  }
  const TYPES: Record<string, { serviceTypeId: string; name: string }[]> = {
    [ROOFING]: [{ serviceTypeId: 'job_type_id:roof_repair', name: 'Roof repair' }, { serviceTypeId: 'job_type_id:roof_install', name: 'Roof installation' }],
    [GUTTER]: [{ serviceTypeId: 'job_type_id:gutter_cleaning', name: 'Gutter cleaning' }],
    [SIDING]: [{ serviceTypeId: 'job_type_id:siding_repair', name: 'Siding repair' }],
  }
  const NAMES: Record<string, string> = { [ROOFING]: 'Roofing contractor', [GUTTER]: 'Gutter cleaning service', [SIDING]: 'Siding contractor' }
  const categoriesOf = (ids: string[]) => ids.filter((id) => NAMES[id]).map((id) => ({ id, name: NAMES[id], serviceTypes: TYPES[id] }))
  const reason = 'The description is thin.'
  const call = (payload: Record<string, unknown>, clientAccountId = 'cA1', agency = 'agA', access: Access = 'AGENCY') =>
    setup(agency, access)({ clientAccountId, kind: 'gbp_profile_update', payload: { reason, ...payload } })
  const names = () => gbpCalls.map((c) => c.name)

  beforeEach(() => {
    features.mockResolvedValue(['tool:gbp'])
    gbpImpl.fullLocationName = async (_c, id) => (id === '123' || id === '456' ? `accounts/9/locations/${id}` : null)
    gbpImpl.listClientLocations = async () => [
      { name: LOC, title: 'Acme Roofing' },
      { name: 'accounts/9/locations/456', title: 'Acme Gutters' },
    ]
    gbpImpl.getLocationProfile = async () => structuredClone(LIVE)
    gbpImpl.getCategories = async (_c, ids) => categoriesOf(ids as string[])
    gbpImpl.categoryServiceTypes = async (_c, ids) => {
      const categories = categoriesOf(ids as string[])
      const serviceTypes = categories.flatMap((c) => c.serviceTypes.map((t) => ({ categoryId: c.id, ...t })))
      return { categories, serviceTypes, serviceTypeNames: Object.fromEntries(serviceTypes.map((t) => [t.serviceTypeId, t.name])) }
    }
    gbpImpl.findCategories = async (_c, name) =>
      String(name).toLowerCase().startsWith('siding')
        ? [{ id: SIDING, name: 'Siding contractor' }, { id: 'categories/gcid:siding_store', name: 'Siding store' }]
        : [{ id: 'categories/gcid:a', name: 'Roof cleaning' }, { id: 'categories/gcid:b', name: 'Roof inspector' }, { id: 'categories/gcid:c', name: 'Roofer supply' }, { id: 'categories/gcid:d', name: 'Other' }]
  })

  it("agency B's token is refused agency A's client", async () => {
    const r = await call({ description: 'New text' }, 'cA1', 'agB')
    expect(r.content[0].text).toBe(`Error: ${CLIENT_SCOPE_REFUSAL}`)
    expect(gbpCalls).toEqual([])
    expect(writes).toHaveLength(0)
  })

  it('a location of another client is refused', async () => {
    const r = await call({ description: 'New text', locationId: '999' })
    expect(r.content[0].text).toBe("Error: That Business Profile isn't one of this client's.")
    expect(names()).not.toContain('getLocationProfile')
    expect(writes).toHaveLength(0)
  })

  it('more than one location needs locationId, and lists them', async () => {
    const r = await call({ description: 'New text' }, 'cA2')
    expect(r.content[0].text).toBe(
      'Error: This client has more than one Business Profile. Pass locationId, one of: 123 (Acme Roofing), 456 (Acme Gutters).',
    )
    expect(writes).toHaveLength(0)
    expect((await call({ description: 'New text', locationId: '456' }, 'cA2')).isError).toBeUndefined()
  })

  it('a location the login cannot see is refused', async () => {
    gbpImpl.fullLocationName = async () => null
    expect((await call({ description: 'New text' })).content[0].text).toBe("Error: The connected login can't see this Business Profile.")
  })

  it('a profile read that fails gives the try-again text', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {})
    gbpImpl.getLocationProfile = async () => {
      throw new Error('GBP GET 500: x')
    }
    expect((await call({ description: 'New text' })).content[0].text).toBe("Error: The Business Profile couldn't be read right now. Try again.")
    expect(log).toHaveBeenCalledWith('[agent-mcp] Business Profile read failed:', 'GBP GET 500: x')
    log.mockRestore()
  })

  it('stores before for changed fields and drops unchanged ones', async () => {
    const r = await call({
      description: 'New text about roofs.',
      // Same as live, in another order: dropped.
      categories: { primary: ROOFING, additional: [GUTTER] },
      regularHours: { periods: [{ day: 'MONDAY', open: '08:00', close: '17:00' }] },
      services: [
        { kind: 'freeform', categoryId: ROOFING, name: 'Skylights' },
        { kind: 'structured', serviceTypeId: 'job_type_id:roof_install', description: 'Full roofs' },
      ],
      manualSteps: ['Add the shingle products by hand.'],
      current: { locationName: 'accounts/1/locations/1', before: {} },
    })
    expect(r.isError).toBeUndefined()
    expect(body(r)).toEqual({
      actionId: 'act1',
      status: 'PENDING',
      changes: ['Description', 'Services'],
      note: "Staff review each change before it goes to Google. Products aren't included: Google has no API for them.",
    })
    expect(writes).toHaveLength(1)
    const payload = writes[0].data.payload as Record<string, unknown>
    expect(writes[0].data).toMatchObject({ kind: 'ACTION', actionKind: 'gbp_profile_update', clientAccountId: 'cA1' })
    expect(payload.categories).toBeUndefined()
    expect(payload.regularHours).toBeUndefined()
    expect(payload.manualSteps).toEqual(['Add the shingle products by hand.'])
    expect(payload.current).toEqual({
      locationName: LOC,
      locationTitle: 'Acme Roofing',
      regionCode: 'US',
      languageCode: 'en',
      before: {
        description: 'We fix roofs.',
        services: [
          { kind: 'structured', serviceTypeId: 'job_type_id:roof_repair' },
          { kind: 'freeform', categoryId: ROOFING, name: 'Skylights' },
        ],
      },
      categoryNames: { [ROOFING]: 'Roofing contractor', [GUTTER]: 'Gutter cleaning service' },
      serviceTypeNames: { 'job_type_id:roof_repair': 'Roof repair', 'job_type_id:roof_install': 'Roof installation', 'job_type_id:gutter_cleaning': 'Gutter cleaning' },
    })
  })

  it('nothing to change is refused', async () => {
    const r = await call({ description: '  We fix roofs. ', categories: { primary: ROOFING, additional: [GUTTER] } })
    expect(r.content[0].text).toBe('Error: Nothing would change. The profile already has these values.')
    expect(writes).toHaveLength(0)
  })

  it('category names resolve to ids, an unknown one lists close matches', async () => {
    const r = await call({ categories: { primary: 'siding CONTRACTOR', additional: [GUTTER] } })
    expect(r.isError).toBeUndefined()
    const payload = writes[0].data.payload as { categories: unknown; current: { categoryNames: Record<string, string> } }
    expect(payload.categories).toEqual({ primary: SIDING, additional: [GUTTER] })
    expect(payload.current.categoryNames[SIDING]).toBe('Siding contractor')
    expect(gbpCalls.find((c) => c.name === 'findCategories')?.args).toEqual(['cA1', 'siding CONTRACTOR', 'US', 'en'])

    writes.length = 0
    const bad = await call({ categories: { primary: 'Roofer', additional: [] } })
    expect(bad.content[0].text).toBe('Error: categories: No Google category is called "Roofer". Close matches: Roof cleaning, Roof inspector, Roofer supply.')
    const unknownId = await call({ categories: { primary: 'categories/gcid:not_a_real_one', additional: [] } })
    expect(unknownId.content[0].text).toBe("Error: categories: categories/gcid:not_a_real_one isn't a Google category.")
    expect(writes).toHaveLength(0)
  })

  it("a structured service outside the categories' service types is refused", async () => {
    const r = await call({ services: [{ kind: 'structured', serviceTypeId: 'job_type_id:siding_repair' }] })
    expect(r.content[0].text).toBe("Error: services: job_type_id:siding_repair isn't a service type of this profile's categories.")
    const freeform = await call({ services: [{ kind: 'freeform', categoryId: SIDING, name: 'Siding' }] })
    expect(freeform.content[0].text).toBe(`Error: services: ${SIDING} isn't one of this profile's categories.`)
    // With the categories changed in the same proposal, their service types count.
    const both = await call({ categories: { primary: SIDING, additional: [] }, services: [{ kind: 'structured', serviceTypeId: 'job_type_id:siding_repair' }] })
    expect(both.isError).toBeUndefined()
    expect(writes).toHaveLength(1)
  })

  it('services on a profile Google locks are refused', async () => {
    gbpImpl.getLocationProfile = async () => ({ ...structuredClone(LIVE), canModifyServiceList: false })
    const r = await call({ services: [{ kind: 'freeform', categoryId: ROOFING, name: 'Skylights' }] })
    expect(r.content[0].text).toBe("Error: Google doesn't allow services to be changed on this profile.")
  })

  it('special hours need regular hours', async () => {
    gbpImpl.getLocationProfile = async () => ({ ...structuredClone(LIVE), regularHours: [] })
    // Special hours must be from today to a year ahead, so a fixed date would expire.
    const date = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
    const r = await call({ specialHours: [{ date, closed: true }] })
    expect(r.content[0].text).toBe('Error: Special hours need regular hours. Add regularHours too.')
  })

  it('a second open profile update for the client is refused', async () => {
    openProfileUpdate = { id: 'older', access: 'AGENCY' }
    const r = await call({ description: 'New text' })
    expect(r.content[0].text).toBe('Error: This client already has a Business Profile update waiting. Approve or dismiss it first.')
    expect(openArgs[0]).toEqual({
      where: { clientAccountId: 'cA1', access: 'AGENCY', kind: 'ACTION', actionKind: 'gbp_profile_update', status: { in: ['PENDING', 'RUNNING', 'FAILED'] } },
      select: { id: true },
    })
    expect(gbpCalls).toEqual([])
    expect(writes).toHaveLength(0)
  })

  it('Business Profile "already waiting": an AGENCY run ignores TEAM work; a TEAM run sees both', async () => {
    const waiting = async (access: Access) => (await call({ description: 'New text' }, 'cA1', 'agA', access)).isError === true
    openProfileUpdate = { id: 'older', access: 'TEAM' }
    expect([await waiting('AGENCY'), await waiting('TEAM')]).toEqual([false, true])
    openProfileUpdate = { id: 'older', access: 'AGENCY' }
    expect([await waiting('AGENCY'), await waiting('TEAM')]).toEqual([true, true])
  })

  it("the note says products aren't included", async () => {
    const r = await call({ description: 'New text' })
    expect(body(r).note).toContain("Products aren't included")
  })

  it('nothing is written to Google', async () => {
    await call({ description: 'New text', services: [{ kind: 'freeform', categoryId: ROOFING, name: 'Chimneys' }] })
    expect(writes).toHaveLength(1)
    expect(names()).not.toContain('updateLocationProfile')
    expect(names().every((n) => ['fullLocationName', 'listClientLocations', 'getLocationProfile', 'getCategories', 'categoryServiceTypes', 'findCategories'].includes(n))).toBe(true)
  })
})

describe('gbp_post location (parity 2026-12-12)', () => {
  beforeEach(() => {
    gbpImpl.listClientLocations = async () => [
      { name: 'accounts/9/locations/123', title: 'Acme Roofing' },
      { name: 'accounts/9/locations/456', title: 'Acme Gutters' },
    ]
  })

  it('a client with two profiles must name one: the refusal lists them', async () => {
    const r = await setup('agA')({ clientAccountId: 'cA2', kind: 'gbp_post', payload: { body: 'Hello' } })
    expect(r.isError).toBe(true)
    expect(r.content[0].text).toBe('Error: This client has more than one Business Profile. Pass locationId, one of: 123 (Acme Roofing), 456 (Acme Gutters).')
    expect(writes).toHaveLength(0)
  })

  it('the chosen profile is stored with its name for the card', async () => {
    const r = await setup('agA')({ clientAccountId: 'cA2', kind: 'gbp_post', payload: { body: 'Hello', locationId: '456', locationTitle: 'Made up' } })
    expect(r.isError).toBeUndefined()
    expect(writes[0].data.payload).toEqual({ body: 'Hello', locationId: '456', locationTitle: 'Acme Gutters' })
  })

  it("a profile that isn't the client's is refused before any Google read", async () => {
    const r = await setup('agA')({ clientAccountId: 'cA1', kind: 'gbp_post', payload: { body: 'Hello', locationId: '456' } })
    expect(r.isError).toBe(true)
    expect(r.content[0].text).toBe("Error: That Business Profile isn't one of this client's.")
    expect(gbpCalls).toHaveLength(0)
    expect(writes).toHaveLength(0)
  })

  it("a linked profile the login can't see is refused", async () => {
    gbpImpl.listClientLocations = async () => [{ name: 'accounts/9/locations/123', title: 'Acme Roofing' }]
    const r = await setup('agA')({ clientAccountId: 'cA2', kind: 'gbp_post', payload: { body: 'Hello', locationId: '456' } })
    expect(r.content[0].text).toBe("Error: The connected login can't see this Business Profile.")
  })

  it('a client with one profile needs no locationId and no Google read', async () => {
    const r = await setup('agA')({ clientAccountId: 'cA1', kind: 'gbp_post', payload: { body: 'Hello' } })
    expect(r.isError).toBeUndefined()
    expect(writes[0].data.payload).toEqual({ body: 'Hello' })
    expect(gbpCalls).toHaveLength(0)
  })
})
