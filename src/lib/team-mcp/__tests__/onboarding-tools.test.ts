/**
 * @jest-environment node
 */
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: { agency: { findUnique: async (q: { where: { id: string } }) => AGENCIES[q.where.id] ?? null } },
}))
const AGENCIES: Record<string, { id: string; name: string; kind: string }> = {
  A: { id: 'A', name: 'Agency A', kind: 'WHITE_LABEL' },
  B: { id: 'B', name: 'Agency B', kind: 'WHITE_LABEL' },
}
jest.mock('@/lib/tenant/db', () => ({ tenantDb: () => ({}) }))
const teamMay = jest.fn()
jest.mock('@/lib/agency-workspace/team-access', () => ({ teamMayConnectReportingLogin: (...a: unknown[]) => teamMay(...a) }))
const platformGoogleClient = jest.fn()
jest.mock('@/lib/platform/google', () => ({ platformGoogleClient: () => platformGoogleClient() }))
const createReportingSignInLink = jest.fn()
jest.mock('@/lib/agencies/sign-in-links', () => ({
  createReportingSignInLink: (...a: unknown[]) => createReportingSignInLink(...a),
  signInLinkUrl: (t: string) => `https://app.test/connect/google/${t}`,
}))
const rotateIntakeLink = jest.fn()
const hasIntakeLink = jest.fn()
jest.mock('@/lib/intake/links', () => ({
  rotateIntakeLink: (...a: unknown[]) => rotateIntakeLink(...a),
  hasIntakeLink: (...a: unknown[]) => hasIntakeLink(...a),
}))

import { registerTeamOnboardingTools } from '../onboarding-tools'
import { TEAM_ACTOR_REFUSAL, TEAM_AGENCY_REFUSAL, type TeamContext } from '../context'

type Result = { content: { text: string }[]; isError?: boolean }
type Handler = (args: Record<string, unknown>) => Promise<Result>
function setup(ctx: TeamContext) {
  const tools = new Map<string, Handler>()
  registerTeamOnboardingTools({ tool: (name: string, _d: string, _s: unknown, h: Handler) => void tools.set(name, h) } as never, ctx)
  return { call: (name: string, args: Record<string, unknown> = {}) => tools.get(name)!(args) }
}
const text = (r: Result) => r.content[0].text.replace(/^Error: /, '')
const onlyA: TeamContext = { key: { id: 'k1', name: 'A only', agencyIds: ['A'], createdById: 'u1' } }

beforeEach(() => {
  jest.resetAllMocks()
  teamMay.mockResolvedValue(true)
  platformGoogleClient.mockReturnValue({ id: 'g' })
  createReportingSignInLink.mockResolvedValue({ token: 'tok', expiresAt: new Date('2026-12-23T00:00:00Z') })
})

describe('create_agency_sign_in_link', () => {
  it('refuses an agency outside the key', async () => {
    const r = await setup(onlyA).call('create_agency_sign_in_link', { agencyId: 'B' })
    expect(text(r)).toBe(TEAM_AGENCY_REFUSAL)
    expect(createReportingSignInLink).not.toHaveBeenCalled()
  })
  it('returns the actor refusal', async () => {
    teamMay.mockResolvedValue(false)
    const r = await setup(onlyA).call('create_agency_sign_in_link', { agencyId: 'A' })
    expect(r.isError).toBe(true)
    expect(text(r)).toBe(TEAM_ACTOR_REFUSAL)
    expect(createReportingSignInLink).not.toHaveBeenCalled()
  })
  it('says when Google sign-in is not set up', async () => {
    platformGoogleClient.mockReturnValue(null)
    const r = await setup(onlyA).call('create_agency_sign_in_link', { agencyId: 'A' })
    expect(text(r)).toBe("Google sign-in isn't set up in this environment")
    expect(createReportingSignInLink).not.toHaveBeenCalled()
  })
  it('makes the link with the key creator and explains it', async () => {
    const r = await setup(onlyA).call('create_agency_sign_in_link', { agencyId: 'A' })
    expect(createReportingSignInLink).toHaveBeenCalledWith({ agencyId: 'A', createdById: 'u1' })
    const body = JSON.parse(r.content[0].text)
    expect(body.url).toBe('https://app.test/connect/google/tok')
    expect(body.expiresAt).toBe('2026-12-23T00:00:00.000Z')
    expect(body.note).toMatch(/once/)
    expect(body.note).toMatch(/7 days/)
    expect(body.note).toMatch(/cancels any earlier/)
  })
})

describe('get_start_form_link', () => {
  const EXISTS =
    "This agency already has a start form link, and it can't be shown again. Pass replace: true to make a new one; the old link stops working."
  it('refuses another agency before reading', async () => {
    const r = await setup(onlyA).call('get_start_form_link', { agencyId: 'B', replace: true })
    expect(text(r)).toBe(TEAM_AGENCY_REFUSAL)
    expect(hasIntakeLink).not.toHaveBeenCalled()
    expect(rotateIntakeLink).not.toHaveBeenCalled()
  })
  it('makes a link when there is none', async () => {
    hasIntakeLink.mockResolvedValue(null)
    rotateIntakeLink.mockResolvedValue({ url: 'https://app.test/start/x' })
    const r = await setup(onlyA).call('get_start_form_link', { agencyId: 'A' })
    expect(JSON.parse(r.content[0].text)).toEqual({ url: 'https://app.test/start/x' })
  })
  it('refuses to replace without replace: true and does not rotate', async () => {
    hasIntakeLink.mockResolvedValue({ createdAt: new Date(), rotatedAt: null })
    const r = await setup(onlyA).call('get_start_form_link', { agencyId: 'A' })
    expect(r.isError).toBe(true)
    expect(text(r)).toBe(EXISTS)
    expect(rotateIntakeLink).not.toHaveBeenCalled()
  })
  it('rotates with replace: true', async () => {
    hasIntakeLink.mockResolvedValue({ createdAt: new Date(), rotatedAt: null })
    rotateIntakeLink.mockResolvedValue({ url: 'https://app.test/start/y' })
    const r = await setup(onlyA).call('get_start_form_link', { agencyId: 'A', replace: true })
    expect(rotateIntakeLink).toHaveBeenCalledWith('A')
    expect(JSON.parse(r.content[0].text)).toEqual({ url: 'https://app.test/start/y' })
  })
})
