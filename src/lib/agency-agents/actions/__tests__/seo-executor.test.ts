/**
 * @jest-environment node
 */
// The seo_fix executor (W3 Task 12), through approveAction with the real executor map and the real
// feature check (agency features come from the mocked platform database). The feature's own create
// helper is mocked: its tests live with it (fix-actions.test.ts).
type Row = Record<string, unknown>

const AGENCY_OF: Record<string, string> = { cA: 'agA', cB: 'agB' }
const FEATURES: Record<string, string[]> = { agA: ['tool:seo-fixes'], agB: [] }
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    clientAccount: {
      findUnique: jest.fn(async (a: { where: { id: string } }) => {
        const agencyId = AGENCY_OF[a.where.id]
        return agencyId ? { agency: { kind: 'WHITE_LABEL', name: 'Agency', features: FEATURES[agencyId] } } : null
      }),
    },
  },
}))

const proposals: Row[] = []
const fakeDb = (agencyId: string) => {
  const own = (r: Row) => AGENCY_OF[r.clientAccountId as string] === agencyId
  const hit = (r: Row, where: Row) => Object.entries(where).every(([k, v]) => v === undefined || typeof v === 'object' || r[k] === v)
  return {
    agentProposal: {
      findFirst: jest.fn(async (a: { where: Row }) => {
        const r = proposals.find((p) => own(p) && hit(p, a.where))
        return r ? { ...r } : null
      }),
      updateMany: jest.fn(async (a: { where: Row; data: Row }) => {
        const hits = proposals.filter((p) => own(p) && hit(p, a.where))
        hits.forEach((p) => Object.assign(p, a.data, a.data.attempts ? { attempts: 1 } : {}))
        return { count: hits.length }
      }),
    },
    clientAccount: { findFirst: jest.fn(async (a: { where: { id: string } }) => (AGENCY_OF[a.where.id] === agencyId ? { id: a.where.id } : null)) },
  }
}
jest.mock('@/lib/tenant/db', () => ({ tenantDb: (id: string) => fakeDb(id) }))

const createFix = jest.fn()
jest.mock('@/lib/seo-autopilot/fix-actions', () => ({
  createSeoFixFromDraftWith: (...a: unknown[]) => createFix(...a),
}))

import { approveAction } from '../run'
import { seoFixExecutor } from '../executors/seo'
import { ACTION_EXECUTORS } from '../executors'
import type { ActionCtx } from '../executors/types'

const PAYLOAD = {
  type: 'TITLE_META',
  pageUrl: 'https://a.example/heaters',
  query: 'water heater repair',
  title: 'Water Heater Repair in Springfield',
  metaDescription: 'Fast water heater repair from licensed plumbers with upfront pricing, on time, every time. Call us today.',
  altTitle: 'Springfield Water Heater Repair',
  altMetaDescription: 'Need water heater repair? Our licensed team arrives on time and gives a clear price before work starts. Call now.',
  why: 'The title misses the search term.',
}

const action = (clientAccountId: string, over: Row = {}): Row => ({
  id: `act-${clientAccountId}`,
  clientAccountId,
  chatId: 'chat1',
  messageId: 'm1',
  agentKey: 'seo',
  kind: 'ACTION',
  actionKind: 'seo_fix',
  payload: PAYLOAD,
  status: 'PENDING',
  version: 0,
  targetId: null,
  attempts: 0,
  approval: null,
  resultUrl: null,
  ...over,
})

beforeEach(() => {
  jest.clearAllMocks()
  proposals.length = 0
  proposals.push(action('cA'), action('cB'))
  createFix.mockResolvedValue({ ok: true, fixId: 'fix1' })
})

it('seo_fix is registered', () => {
  expect(ACTION_EXECUTORS.seo_fix).toBe(seoFixExecutor)
})

it('seo_fix needs tool:seo-fixes', async () => {
  const r = await approveAction('agB', 'act-cB', 'u1', 0)
  expect(r).toEqual({ ok: false, error: 'SEO Fixes is off for this agency.', status: 'PENDING' })
  expect(createFix).not.toHaveBeenCalled()
})

it('an approved fix goes into the queue and saves its id as the target', async () => {
  const r = await approveAction('agA', 'act-cA', 'u1', 0)
  expect(r).toEqual({
    ok: true,
    status: 'DONE',
    url: '/portal/tools/seo-fixes?tab=review',
    note: 'Added to SEO Fixes. Apply it on the site, then mark it done.',
  })
  expect(createFix).toHaveBeenCalledWith(expect.anything(), 'cA', expect.objectContaining({ type: 'TITLE_META' }), 'u1')
  expect(proposals[0]).toMatchObject({ status: 'DONE', targetId: 'fix1' })
})

it("agency B can't approve agency A's action", async () => {
  expect(await approveAction('agB', 'act-cA', 'u1', 0)).toEqual({ ok: false, error: 'Not found.' })
  expect(createFix).not.toHaveBeenCalled()
})

it('a refused fix fails with its public text and saves no target', async () => {
  createFix.mockResolvedValue({ ok: false, error: "That page isn't on this client's website." })
  const r = await approveAction('agA', 'act-cA', 'u1', 0)
  expect(r).toEqual({ ok: false, error: "That page isn't on this client's website.", status: 'FAILED' })
  expect(proposals[0].targetId).toBeNull()
})

it('approve again reuses the fix', async () => {
  const ctx = {
    db: fakeDb('agA'),
    agencyId: 'agA',
    userId: 'u1',
    now: new Date(),
    proposal: { id: 'act-cA', clientAccountId: 'cA', chatId: 'chat1', messageId: 'm1', agentKey: 'seo', targetId: 'fix1' },
    payload: PAYLOAD,
    approval: undefined,
    saveTarget: jest.fn(),
  } as unknown as ActionCtx<'seo_fix'>
  expect(await seoFixExecutor.preflight(ctx)).toBeNull()
  expect(await seoFixExecutor.execute(ctx)).toEqual({
    ok: true,
    url: '/portal/tools/seo-fixes?tab=review',
    note: 'Added to SEO Fixes. Apply it on the site, then mark it done.',
  })
  expect(createFix).not.toHaveBeenCalled()
  expect(ctx.saveTarget).not.toHaveBeenCalled()
})
