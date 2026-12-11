/**
 * @jest-environment node
 */
// The gbp_profile_update executor (W3 Task 13), through approveAction with the real executor map, the
// real feature check, the real isGbpConfigured (its client login mocked one level down) and the real
// outbound.ts. The Business Profile API helpers are mocked; errors.ts is real.
type Row = Record<string, unknown>

const AGENCY_OF: Record<string, string> = { cA: 'agA', cG: 'agCanary', cN: 'agCanary', cB: 'agB' }
const FEATURES: Record<string, string[]> = { agA: ['tool:gbp'], agCanary: ['tool:gbp'], agB: ['tool:gbp'] }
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

const getLocationProfile = jest.fn()
const updateLocationProfile = jest.fn()
const getLocationGoogleUpdated = jest.fn()
const getVoiceOfMerchantState = jest.fn()
jest.mock('@/lib/gbp/api', () => ({
  getLocationProfile: (...a: unknown[]) => getLocationProfile(...a),
  updateLocationProfile: (...a: unknown[]) => updateLocationProfile(...a),
  getLocationGoogleUpdated: (...a: unknown[]) => getLocationGoogleUpdated(...a),
  getVoiceOfMerchantState: (...a: unknown[]) => getVoiceOfMerchantState(...a),
}))

// isGbpConfigured runs for real: GBP sign-in is set up and each client's login resolves (or not).
const checkClientLogin = jest.fn()
jest.mock('@/lib/agencies/google-oauth', () => ({ googleClientFor: () => ({ id: 'client-id', secret: 'client-secret' }) }))
jest.mock('@/lib/agencies/sign-in-links', () => ({ hasWorkingGoogle: jest.fn() }))
jest.mock('@/lib/platform/client-login', () => ({
  ...jest.requireActual('@/lib/platform/client-login'),
  checkClientLogin: (...a: unknown[]) => checkClientLogin(...a),
}))
jest.mock('@/lib/platform/data-source-ids', () => ({ ...jest.requireActual('@/lib/platform/data-source-ids'), ownerOfExternalId: jest.fn() }))
const locationUsableByClient = jest.fn()
jest.mock('@/lib/agencies/google', () => ({
  ...jest.requireActual('@/lib/agencies/google'),
  locationUsableByClient: (...a: unknown[]) => locationUsableByClient(...a),
}))

import { approveAction, NEEDS_EDIT, NOT_FOUND } from '../run'
import { ACTION_EXECUTORS } from '../executors'
import { GBP_CONNECT } from '../executors/gbp'
import {
  PROFILE_CHANGED,
  PROFILE_CONFIRM_CATEGORIES,
  PROFILE_FAILED,
  PROFILE_NEEDS_MANAGER,
  PROFILE_NOT_CLIENTS,
  PROFILE_OFF,
  PROFILE_SPECIAL_TICK_REGULAR,
  gbpProfileExecutor,
} from '../executors/gbp-profile'
import { GbpHttpError } from '@/lib/gbp/errors'

const ROOFING = 'categories/gcid:roofing_contractor'
const GUTTER = 'categories/gcid:gutter_cleaning_service'
const SIDING = 'categories/gcid:siding_contractor'
const LOC: Record<string, string> = { cA: 'accounts/1/locations/10', cG: 'accounts/2/locations/20', cN: 'accounts/2/locations/30', cB: 'accounts/3/locations/40' }
const MAPS = 'https://maps.google.com/?cid=1'

const LIVE = {
  title: 'Acme Roofing',
  primaryCategory: 'Roofing contractor',
  additionalCategories: ['Gutter cleaning service'],
  primaryCategoryId: ROOFING,
  additionalCategoryIds: [GUTTER],
  regionCode: 'US',
  languageCode: 'en',
  services: [{ kind: 'structured', serviceTypeId: 'job_type_id:roof_repair', name: null, description: null, price: null }],
  canModifyServiceList: true,
  hasPendingEdits: false,
  phone: null,
  website: null,
  address: null,
  serviceArea: [],
  regularHours: [{ day: 'MONDAY', open: '08:00', close: '17:00' }],
  specialHours: [],
  description: 'We fix roofs.',
  openStatus: 'OPEN',
  mapsUri: MAPS,
}
const live = (over: Record<string, unknown> = {}) => ({ ...structuredClone(LIVE), ...over })
const AFTER = {
  description: 'We repair and replace roofs across the county.',
  categories: { primary: SIDING, additional: [GUTTER] },
  services: [{ kind: 'freeform', categoryId: ROOFING, name: 'Skylights' }],
}
/** The live profile once every proposed field went through. */
const APPLIED = live({
  description: AFTER.description,
  primaryCategoryId: SIDING,
  additionalCategoryIds: [GUTTER],
  services: [{ kind: 'freeform', categoryId: ROOFING, name: 'Skylights', description: null, price: null }],
})

function payloadFor(clientAccountId: string, over: Row = {}): Row {
  return {
    reason: 'The description is thin.',
    ...AFTER,
    current: {
      locationName: LOC[clientAccountId],
      locationTitle: 'Acme Roofing',
      regionCode: 'US',
      languageCode: 'en',
      before: {
        description: 'We fix roofs.',
        categories: { primary: ROOFING, additional: [GUTTER] },
        services: [{ kind: 'structured', serviceTypeId: 'job_type_id:roof_repair' }],
      },
      categoryNames: { [ROOFING]: 'Roofing contractor', [GUTTER]: 'Gutter cleaning service', [SIDING]: 'Siding contractor' },
      serviceTypeNames: { 'job_type_id:roof_repair': 'Roof repair' },
    },
    ...over,
  }
}

const action = (clientAccountId: string, over: Row = {}): Row => ({
  id: `act-${clientAccountId}`,
  clientAccountId,
  chatId: `chat-${clientAccountId}`,
  messageId: 'm1',
  agentKey: 'seo',
  kind: 'ACTION',
  actionKind: 'gbp_profile_update',
  payload: payloadFor(clientAccountId),
  status: 'PENDING',
  version: 0,
  targetId: null,
  attempts: 0,
  approval: null,
  resultUrl: null,
  ...over,
})
const row = (clientAccountId: string) => proposals.find((p) => p.clientAccountId === clientAccountId) as Row

const ENV = { ...process.env }

beforeEach(() => {
  jest.clearAllMocks()
  process.env.OUTBOUND_MODE = 'live'
  proposals.length = 0
  proposals.push(action('cA'), action('cG'), action('cN'), action('cB'))
  checkClientLogin.mockImplementation(async (id: string) =>
    id === 'cA' || id === 'cB' ? { ok: true, kind: 'AGENCY' } : id === 'cG' ? { ok: true, kind: 'GREY' } : { ok: false, code: 'not_connected' },
  )
  locationUsableByClient.mockImplementation(async (clientId: string, name: string) => LOC[clientId] === name)
  // Reset, not just cleared: a queued once-value left by a test that never read must not leak.
  getLocationProfile.mockReset().mockResolvedValueOnce(live()).mockResolvedValue(APPLIED)
  updateLocationProfile.mockReset().mockResolvedValue(undefined)
  getLocationGoogleUpdated.mockReset().mockResolvedValue({ pendingMask: [], diffMask: [], hasGoogleUpdated: false })
  getVoiceOfMerchantState.mockReset().mockResolvedValue({ hasVoiceOfMerchant: true, verifyPending: false })
})

afterAll(() => {
  process.env = ENV
})

it('gbp_profile_update is registered', () => {
  expect(ACTION_EXECUTORS.gbp_profile_update).toBe(gbpProfileExecutor)
})

it('OUTBOUND_MODE=off refuses in preflight, no Google write', async () => {
  process.env.OUTBOUND_MODE = 'off'
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
  const r = await approveAction('agA', 'act-cA', 'u1', 0, { fields: ['description'] })
  expect(r).toEqual({ ok: false, error: PROFILE_OFF, status: 'FAILED' })
  expect(PROFILE_OFF).toBe('Changing the Business Profile is off right now.')
  expect(row('cA')).toMatchObject({ status: 'FAILED', error: PROFILE_OFF, targetId: null })
  expect(getLocationProfile).not.toHaveBeenCalled()
  expect(updateLocationProfile).not.toHaveBeenCalled()
  warn.mockRestore()
})

it('categories without confirmation are refused before the claim', async () => {
  const r = await approveAction('agA', 'act-cA', 'u1', 0, { fields: ['categories'] })
  expect(r).toEqual({ ok: false, error: PROFILE_CONFIRM_CATEGORIES, status: 'PENDING' })
  expect(PROFILE_CONFIRM_CATEGORIES).toBe('Confirm the category change first.')
  expect(row('cA')).toMatchObject({ status: 'PENDING', attempts: 0 })
  expect(getLocationProfile).not.toHaveBeenCalled()
})

it('a ticked field the payload does not change needs an edit; no fields at all too', async () => {
  expect(await approveAction('agA', 'act-cA', 'u1', 0, { fields: ['regularHours'] })).toEqual({ ok: false, error: NEEDS_EDIT, status: 'PENDING' })
  expect(await approveAction('agA', 'act-cA', 'u1', 0, { fields: [] })).toEqual({ ok: false, error: NEEDS_EDIT, status: 'PENDING' })
  expect(await approveAction('agA', 'act-cA', 'u1', 0)).toEqual({ ok: false, error: NEEDS_EDIT, status: 'PENDING' })
})

it('special hours on a profile with no regular hours need regular hours ticked', () => {
  const payload = {
    reason: 'r',
    regularHours: { periods: [{ day: 'MONDAY', open: '08:00', close: '17:00' }] },
    specialHours: [{ date: '2026-12-25', closed: true }],
    current: { before: { regularHours: { periods: [] }, specialHours: [] } },
  } as never
  expect(gbpProfileExecutor.checkApproval?.(payload, { fields: ['specialHours'] })).toBe(PROFILE_SPECIAL_TICK_REGULAR)
  expect(PROFILE_SPECIAL_TICK_REGULAR).toBe('Special hours need regular hours. Tick regular hours too.')
  expect(gbpProfileExecutor.checkApproval?.(payload, { fields: ['specialHours', 'regularHours'] })).toBeNull()
})

it('only the ticked fields are sent', async () => {
  const r = await approveAction('agA', 'act-cA', 'u1', 0, { fields: ['description', 'services'] })
  expect(r).toEqual({ ok: true, status: 'DONE', url: MAPS, note: 'Description: applied.\nServices: applied.' })
  expect(updateLocationProfile).toHaveBeenCalledTimes(1)
  expect(updateLocationProfile).toHaveBeenCalledWith(
    LOC.cA,
    {
      profile: { description: AFTER.description },
      serviceItems: [{ freeFormServiceItem: { category: ROOFING, label: { displayName: 'Skylights', languageCode: 'en' } } }],
    },
    ['profile.description', 'serviceItems'],
    { clientAccountId: 'cA' },
  )
  expect(getLocationGoogleUpdated).toHaveBeenCalledWith('cA', '10', ['profile.description', 'serviceItems'])
  expect(getVoiceOfMerchantState).not.toHaveBeenCalled()
  expect(row('cA')).toMatchObject({ status: 'DONE', targetId: LOC.cA, approval: { fields: ['description', 'services'] } })
})

it('a field changed since the proposal fails before any write', async () => {
  getLocationProfile.mockReset().mockResolvedValue(live({ description: 'Someone changed this.' }))
  const r = await approveAction('agA', 'act-cA', 'u1', 0, { fields: ['description', 'services'] })
  expect(r).toEqual({ ok: false, error: PROFILE_CHANGED, status: 'FAILED' })
  expect(PROFILE_CHANGED).toBe('The Business Profile changed since this was proposed. Ask the agent to propose it again.')
  expect(updateLocationProfile).not.toHaveBeenCalled()
  expect(row('cA').targetId).toBeNull()
})

it('approve again after a crash skips fields already applied', async () => {
  proposals[0].status = 'FAILED'
  // The description went through before the crash; services didn't.
  getLocationProfile.mockReset().mockResolvedValueOnce(live({ description: AFTER.description })).mockResolvedValue(APPLIED)
  const r = await approveAction('agA', 'act-cA', 'u1', 0, { fields: ['description', 'services'] })
  expect(r).toMatchObject({ ok: true, status: 'DONE' })
  expect(updateLocationProfile).toHaveBeenCalledWith(LOC.cA, expect.not.objectContaining({ profile: expect.anything() }), ['serviceItems'], {
    clientAccountId: 'cA',
  })

  // Everything already applied: no write at all, still DONE.
  proposals[0].status = 'FAILED'
  updateLocationProfile.mockClear()
  getLocationProfile.mockReset().mockResolvedValue(APPLIED)
  const again = await approveAction('agA', 'act-cA', 'u1', 0, { fields: ['description', 'services'] })
  expect(again).toEqual({ ok: true, status: 'DONE', url: MAPS, note: 'Description: applied.\nServices: applied.' })
  expect(updateLocationProfile).not.toHaveBeenCalled()
})

it('services on a profile Google locks are refused before the write', async () => {
  getLocationProfile.mockReset().mockResolvedValue(live({ canModifyServiceList: false }))
  const r = await approveAction('agA', 'act-cA', 'u1', 0, { fields: ['services'] })
  expect(r).toEqual({ ok: false, error: "Google doesn't allow services to be changed on this profile.", status: 'FAILED' })
  expect(updateLocationProfile).not.toHaveBeenCalled()
})

it('403 says the account needs Manager or Owner access', async () => {
  updateLocationProfile.mockRejectedValue(new GbpHttpError('PATCH', 403, '{"error":{"code":403,"message":"The caller does not have permission","status":"PERMISSION_DENIED"}}'))
  const r = await approveAction('agA', 'act-cA', 'u1', 0, { fields: ['description'] })
  expect(r).toEqual({ ok: false, error: PROFILE_NEEDS_MANAGER, status: 'FAILED' })
  expect(PROFILE_NEEDS_MANAGER).toBe('The connected Google account needs Manager or Owner access to this Business Profile.')
  expect(String(row('cA').errorDetail)).toContain('PERMISSION_DENIED')
  // The target is saved just before the write (a late run stops there); a failed write took nothing,
  // so the target discards to nothing and an edit still goes through.
  expect(row('cA').targetId).toBe(LOC.cA)
  await expect(gbpProfileExecutor.discardTarget!({ targetId: LOC.cA } as never)).resolves.toBeUndefined()
})

it('the target is saved before the write, so a run whose claim is gone never PATCHes', async () => {
  const saveTarget = jest.fn(async () => {
    throw new Error('claim lost')
  })
  const ctx = {
    db: {},
    agencyId: 'agA',
    userId: 'u1',
    now: new Date(),
    proposal: { id: 'act-cA', clientAccountId: 'cA', chatId: 'chat-cA', messageId: 'm1', agentKey: 'seo', targetId: null },
    payload: payloadFor('cA'),
    approval: { fields: ['description'] },
    saveTarget,
  }
  await expect(gbpProfileExecutor.execute(ctx as never)).rejects.toThrow('claim lost')
  expect(getLocationProfile).toHaveBeenCalledTimes(1)
  expect(updateLocationProfile).not.toHaveBeenCalled()
})

it("400 passes Google's reason, raw text only in errorDetail", async () => {
  const google = JSON.stringify({
    error: {
      code: 400,
      message: 'Request contains an invalid argument.',
      status: 'INVALID_ARGUMENT',
      details: [{ '@type': 'type.googleapis.com/google.rpc.BadRequest', fieldViolations: [{ field: 'secret_internal_field' }] }],
    },
  })
  updateLocationProfile.mockRejectedValue(new GbpHttpError('PATCH', 400, google))
  const r = await approveAction('agA', 'act-cA', 'u1', 0, { fields: ['description'] })
  expect(r).toEqual({ ok: false, error: 'Google refused the change: INVALID_ARGUMENT: Request contains an invalid argument.', status: 'FAILED' })
  expect(row('cA').error).not.toContain('secret_internal_field')
  expect(String(row('cA').errorDetail)).toContain('secret_internal_field')

  updateLocationProfile.mockRejectedValue(new Error('socket hang up'))
  proposals[0].status = 'FAILED'
  getLocationProfile.mockReset().mockResolvedValue(live())
  expect(await approveAction('agA', 'act-cA', 'u1', 0, { fields: ['description'] })).toEqual({ ok: false, error: PROFILE_FAILED, status: 'FAILED' })
  expect(PROFILE_FAILED).toBe('Changing the Business Profile failed. Try again.')
})

it('pending and applied fields are reported per field', async () => {
  getLocationGoogleUpdated.mockResolvedValue({ pendingMask: ['profile'], diffMask: [], hasGoogleUpdated: true })
  getLocationProfile.mockReset().mockResolvedValueOnce(live()).mockResolvedValue(live({ services: APPLIED.services }))
  const r = await approveAction('agA', 'act-cA', 'u1', 0, { fields: ['description', 'services'] })
  expect(r).toMatchObject({ ok: true, note: "Description: waiting for Google's review.\nServices: applied." })
})

it('a failed re-read still finishes DONE with the check line', async () => {
  const log = jest.spyOn(console, 'error').mockImplementation(() => {})
  getLocationGoogleUpdated.mockRejectedValue(new Error('GBP GET 500: x'))
  const r = await approveAction('agA', 'act-cA', 'u1', 0, { fields: ['description'] })
  expect(r).toEqual({ ok: true, status: 'DONE', url: MAPS, note: "Sent. Google's status couldn't be read; check Business Profile." })
  expect(row('cA')).toMatchObject({ status: 'DONE', targetId: LOC.cA })
  log.mockRestore()
})

it('category change reads voice of merchant and says verify again', async () => {
  getVoiceOfMerchantState.mockResolvedValue({ hasVoiceOfMerchant: false, verifyPending: true })
  const r = await approveAction('agA', 'act-cA', 'u1', 0, { fields: ['categories'], confirmCategoryChange: true })
  expect(updateLocationProfile).toHaveBeenCalledWith(
    LOC.cA,
    { categories: { primaryCategory: { name: SIDING }, additionalCategories: [{ name: GUTTER }] } },
    ['categories'],
    { clientAccountId: 'cA' },
  )
  expect(getVoiceOfMerchantState).toHaveBeenCalledWith('cA', '10')
  expect(r).toMatchObject({
    ok: true,
    note: 'Categories: applied.\nGoogle wants this profile verified again. Open Business Profile to verify it.',
  })
})

it('no voice of merchant without verify (under review, suspended) is not a verify line', async () => {
  getVoiceOfMerchantState.mockResolvedValue({ hasVoiceOfMerchant: false, verifyPending: false })
  const r = await approveAction('agA', 'act-cA', 'u1', 0, { fields: ['categories'], confirmCategoryChange: true })
  expect(r).toEqual({ ok: true, status: 'DONE', url: MAPS, note: 'Categories: applied.' })
})

it('a failed voice of merchant read loses only the verify line, never the field statuses', async () => {
  const log = jest.spyOn(console, 'error').mockImplementation(() => {})
  getVoiceOfMerchantState.mockRejectedValue(new Error('GBP GET 403: Verifications API disabled'))
  getLocationGoogleUpdated.mockResolvedValue({ pendingMask: ['categories'], diffMask: [], hasGoogleUpdated: true })
  const r = await approveAction('agA', 'act-cA', 'u1', 0, { fields: ['description', 'categories'], confirmCategoryChange: true })
  expect(r).toEqual({ ok: true, status: 'DONE', url: MAPS, note: "Description: applied.\nCategories: waiting for Google's review." })
  log.mockRestore()
})

it('two agencies', async () => {
  // Agency A on its own login and a canary on the grey account both pass preflight and go out.
  expect(await approveAction('agA', 'act-cA', 'u1', 0, { fields: ['description'] })).toMatchObject({ ok: true, status: 'DONE' })
  getLocationProfile.mockReset().mockResolvedValueOnce(live()).mockResolvedValue(APPLIED)
  expect(await approveAction('agCanary', 'act-cG', 'u1', 0, { fields: ['description'] })).toMatchObject({ ok: true, status: 'DONE' })
  expect(updateLocationProfile).toHaveBeenNthCalledWith(2, LOC.cG, expect.anything(), ['profile.description'], { clientAccountId: 'cG' })
  // A canary client with neither login is refused with the connect text, and nothing is read.
  getLocationProfile.mockClear()
  expect(await approveAction('agCanary', 'act-cN', 'u1', 0, { fields: ['description'] })).toEqual({ ok: false, error: GBP_CONNECT, status: 'FAILED' })
  expect(GBP_CONNECT).toBe('Connect Business Profile for this agency first.')
  expect(getLocationProfile).not.toHaveBeenCalled()
})

it("a location that isn't the client's is refused in preflight", async () => {
  locationUsableByClient.mockResolvedValue(false)
  const r = await approveAction('agA', 'act-cA', 'u1', 0, { fields: ['description'] })
  expect(r).toEqual({ ok: false, error: PROFILE_NOT_CLIENTS, status: 'FAILED' })
  expect(PROFILE_NOT_CLIENTS).toBe("That Business Profile isn't one of this client's.")
  expect(getLocationProfile).not.toHaveBeenCalled()
})

it("agency B can't approve agency A's profile update", async () => {
  expect(await approveAction('agB', 'act-cA', 'u1', 0, { fields: ['description'] })).toEqual({ ok: false, error: NOT_FOUND })
  expect(getLocationProfile).not.toHaveBeenCalled()
  expect(updateLocationProfile).not.toHaveBeenCalled()
  expect(row('cA').status).toBe('PENDING')
})
