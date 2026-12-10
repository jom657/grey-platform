/**
 * @jest-environment node
 */
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: {} }))

type Row = { id: string; agencyId: string }
const CLIENTS: Row[] = [
  { id: 'cA1', agencyId: 'agA' },
  { id: 'cB1', agencyId: 'agB' },
]
const REVIEWS = [{ reviewId: 'revA', clientAccountId: 'cA1' }]
const writes: { agencyId: string; data: Record<string, unknown> }[] = []
const countArgs: Record<string, unknown>[] = []
let existing = 0
let running: { startedAt: Date | null } | null = { startedAt: new Date('2026-12-10T10:00:00Z') }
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
    agentChatMessage: { findFirst: () => Promise.resolve(running) },
    agentProposal: {
      count: (args: Record<string, unknown>) => {
        countArgs.push(args)
        return Promise.resolve(existing)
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
jest.mock('@/lib/gbp/api', () => mockLiveModule())
jest.mock('@/lib/gbp/post-actions', () => mockLiveModule())
jest.mock('@/lib/gbp/reply-actions', () => mockLiveModule())
jest.mock('@/lib/social/connection', () => mockLiveModule())
jest.mock('@/lib/wordpress/client', () => mockLiveModule())
jest.mock('@/lib/google-drive', () => mockLiveModule())

const seoFixDraftErrors = jest.fn()
jest.mock('@/lib/seo-autopilot/fix-actions', () => ({ seoFixDraftErrors: (...a: unknown[]) => seoFixDraftErrors(...a) }))

import { registerAgentActionTools } from '../mcp/action-tools'
import { CLIENT_SCOPE_REFUSAL, type RunContext } from '../run-context'

type Result = { content: { text: string }[]; isError?: boolean }
type Handler = (args: Record<string, unknown>) => Promise<Result>
function setup(agencyId: string) {
  const handlers: Record<string, Handler> = {}
  const ctx: RunContext = {
    token: { agencyId, clientAccountId: null, chatId: 'chat1', agentKey: 'seo', exp: Date.now() + 60000 },
    agency: { id: agencyId, kind: agencyId === 'agA' ? 'HOUSE' : 'WHITE_LABEL', name: 'N' },
  }
  registerAgentActionTools({ tool: (n: string, _d: string, _s: unknown, h: Handler) => { handlers[n] = h } } as never, ctx)
  return handlers.propose_action
}
const body = (r: Result) => JSON.parse(r.content[0].text)

beforeEach(() => {
  writes.length = 0
  countArgs.length = 0
  existing = 0
  running = { startedAt: new Date('2026-12-10T10:00:00Z') }
  features.mockReset().mockResolvedValue(['tool:gbp', 'tool:content', 'tool:agents'])
  mockLive.mockReset()
  seoFixDraftErrors.mockReset().mockResolvedValue([])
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
    agentKey: 'seo',
    clientAccountId: 'cA1',
  })
})

it('26th action in one run refused, counting only unlinked rows since the reply started', async () => {
  existing = 25
  const r = await setup('agA')(post)
  expect(r.isError).toBe(true)
  expect(r.content[0].text).toContain('Too many actions in one reply.')
  expect(writes).toHaveLength(0)
  expect(countArgs[0]).toEqual({
    where: { chatId: 'chat1', kind: 'ACTION', messageId: null, createdAt: { gte: new Date('2026-12-10T10:00:00Z') } },
  })
  existing = 24
  expect((await setup('agA')(post)).isError).toBeUndefined()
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
