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
const CLIENTS = [
  { id: 'cA1', agencyId: 'A', status: 'ACTIVE' },
  { id: 'cB1', agencyId: 'B', status: 'ACTIVE' },
]
jest.mock('@/lib/tenant/db', () => ({
  tenantDb: (agencyId: string) => ({
    clientAccount: {
      findFirst: async (q: { where: { id: string } }) => {
        const c = CLIENTS.find((x) => x.agencyId === agencyId && x.id === q.where.id)
        return c ? { id: c.id, status: c.status } : null
      },
    },
  }),
}))
const createClientRecord = jest.fn()
jest.mock('@/lib/clients/create', () => ({ createClientRecord: (...a: unknown[]) => createClientRecord(...a) }))
const findDuplicateClient = jest.fn()
const approveSubmission = jest.fn()
jest.mock('@/lib/intake/submissions', () => ({
  findDuplicateClient: (...a: unknown[]) => findDuplicateClient(...a),
  approveSubmission: (...a: unknown[]) => approveSubmission(...a),
}))
const buildAccessPanel = jest.fn()
jest.mock('@/lib/client-access/panel', () => ({ buildAccessPanel: (...a: unknown[]) => buildAccessPanel(...a) }))
const agencyChecklists = jest.fn()
const onboardingMatrix = jest.fn()
jest.mock('@/lib/platform-health/onboarding', () => ({
  REQUIRED_SERVICES: ['GOOGLE_GBP', 'GOOGLE_GSC', 'GOOGLE_GA', 'WEBSITE', 'DRIVE'],
  agencyChecklists: (...a: unknown[]) => agencyChecklists(...a),
  onboardingMatrix: (...a: unknown[]) => onboardingMatrix(...a),
}))
const sendEmail = jest.fn()
jest.mock('@/lib/email', () => ({ sendEmail: (...a: unknown[]) => sendEmail(...a) }))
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
const currentIntakeLink = jest.fn()
jest.mock('@/lib/intake/links', () => ({
  rotateIntakeLink: (...a: unknown[]) => rotateIntakeLink(...a),
  currentIntakeLink: (...a: unknown[]) => currentIntakeLink(...a),
}))

import { registerTeamOnboardingTools } from '../onboarding-tools'
import { logCategoryOf } from '../log-category'
import { TEAM_ACTOR_REFUSAL, TEAM_AGENCY_REFUSAL, TEAM_CLIENT_REFUSAL, type TeamContext } from '../context'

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
    "This agency already has a start form link, and it was made before links could be shown again. Pass replace: true to make a new one; the old link stops working."
  it('refuses another agency before reading', async () => {
    const r = await setup(onlyA).call('get_start_form_link', { agencyId: 'B', replace: true })
    expect(text(r)).toBe(TEAM_AGENCY_REFUSAL)
    expect(currentIntakeLink).not.toHaveBeenCalled()
    expect(rotateIntakeLink).not.toHaveBeenCalled()
  })
  it('makes a link when there is none', async () => {
    currentIntakeLink.mockResolvedValue(null)
    rotateIntakeLink.mockResolvedValue({ url: 'https://app.test/start/x' })
    const r = await setup(onlyA).call('get_start_form_link', { agencyId: 'A' })
    expect(JSON.parse(r.content[0].text)).toEqual({ url: 'https://app.test/start/x' })
  })
  it('returns the existing link and does not rotate', async () => {
    currentIntakeLink.mockResolvedValue({ url: 'https://app.test/start/old', createdAt: new Date(), rotatedAt: null })
    const r = await setup(onlyA).call('get_start_form_link', { agencyId: 'A' })
    expect(JSON.parse(r.content[0].text)).toEqual({ url: 'https://app.test/start/old' })
    expect(rotateIntakeLink).not.toHaveBeenCalled()
  })
  it('refuses to replace an old link that cannot be shown without replace: true', async () => {
    currentIntakeLink.mockResolvedValue({ url: null, createdAt: new Date(), rotatedAt: null })
    const r = await setup(onlyA).call('get_start_form_link', { agencyId: 'A' })
    expect(r.isError).toBe(true)
    expect(text(r)).toBe(EXISTS)
    expect(rotateIntakeLink).not.toHaveBeenCalled()
  })
  it('rotates with replace: true', async () => {
    currentIntakeLink.mockResolvedValue({ url: 'https://app.test/start/old', createdAt: new Date(), rotatedAt: null })
    rotateIntakeLink.mockResolvedValue({ url: 'https://app.test/start/y' })
    const r = await setup(onlyA).call('get_start_form_link', { agencyId: 'A', replace: true })
    expect(rotateIntakeLink).toHaveBeenCalledWith('A')
    expect(JSON.parse(r.content[0].text)).toEqual({ url: 'https://app.test/start/y' })
  })
})

const FAILED = "Couldn't be created. Try this one again."

describe('create_clients', () => {
  function rows25() {
    const rows: Record<string, unknown>[] = Array.from({ length: 25 }, (_, i) => ({
      businessName: `Client ${i + 1}`,
      website: `https://c${i + 1}.test`,
      contactEmail: `owner${i + 1}@private.test`,
    }))
    delete rows[6].businessName
    rows[11] = { businessName: 'Again', website: 'https://c3.test' }
    return rows
  }
  beforeEach(() => {
    let n = 0
    const made = new Map<string, string>()
    createClientRecord.mockImplementation(async (d: { businessName: string; website?: string }) => {
      if (d.businessName === 'Client 20') throw new Error('boom secret owner20@private.test')
      const id = `new${++n}`
      if (d.website) made.set(d.website, id)
      return { id, businessName: d.businessName }
    })
    findDuplicateClient.mockImplementation(async (_a: string, c: { website?: string }) => {
      const id = c.website ? made.get(c.website) : undefined
      return id ? { clientAccountId: id, name: 'Client 3' } : null
    })
  })

  it('creates 22 of 25, flags invalid, duplicate and failed rows and echoes no contact details', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {})
    const r = await setup(onlyA).call('create_clients', { agencyId: 'A', clients: rows25() })
    const body = JSON.parse(r.content[0].text)
    expect(body.created).toBe(22)
    expect(body.skipped).toBe(3)
    expect(body.rows).toHaveLength(25)
    expect(body.rows[0]).toEqual({ row: 1, name: 'Client 1', status: 'created', clientId: 'new1' })
    expect(body.rows[6]).toEqual({ row: 7, name: '', status: 'invalid', reason: 'Invalid fields: businessName' })
    expect(body.rows[11]).toEqual({ row: 12, name: 'Again', status: 'duplicate', clientId: body.rows[2].clientId })
    expect(body.rows[19]).toEqual({ row: 20, name: 'Client 20', status: 'failed', reason: FAILED })
    expect(r.content[0].text).not.toContain('private.test')
    expect(r.content[0].text).not.toContain('boom')
    expect(JSON.stringify(spy.mock.calls)).not.toContain('boom')
    expect(JSON.stringify(spy.mock.calls)).not.toContain('private.test')
    spy.mockRestore()
  })
  it('a row that throws leaves one server line with the tool, agency, row and error name only', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {})
    createClientRecord.mockReset()
    createClientRecord.mockImplementation(async () => {
      throw Object.assign(new Error('boom secret owner20@private.test'), { code: 'P2002', name: 'PrismaClientKnownRequestError' })
    })
    await setup(onlyA).call('create_clients', { agencyId: 'A', clients: [{ businessName: 'Zed Corp', contactEmail: 'z@private.test' }] })
    expect(spy).toHaveBeenCalledTimes(1)
    const line = spy.mock.calls[0].join(' ')
    expect(line).toContain('create_clients')
    expect(line).toContain('A')
    expect(line).toContain('row 1')
    expect(line).toContain('P2002')
    for (const leak of ['boom', 'secret', 'private.test', 'Zed']) expect(line).not.toContain(leak)
    expect(spy.mock.calls[0].every((a) => typeof a === 'string')).toBe(true)
    spy.mockRestore()
  })
  it('a plain error is logged by its name only', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {})
    createClientRecord.mockReset()
    createClientRecord.mockRejectedValue(new TypeError('value x@private.test'))
    await setup(onlyA).call('create_clients', { agencyId: 'A', clients: [{ businessName: 'Q' }] })
    const line = spy.mock.calls[0].join(' ')
    expect(line).toContain('TypeError')
    expect(line).not.toContain('private.test')
    spy.mockRestore()
  })
  it('catches a repeat inside the list because rows run one after another', async () => {
    const r = await setup(onlyA).call('create_clients', {
      agencyId: 'A',
      clients: [{ businessName: 'X', website: 'https://x.test' }, { businessName: 'X2', website: 'https://x.test' }],
    })
    const body = JSON.parse(r.content[0].text)
    expect(body.rows.map((x: { status: string }) => x.status)).toEqual(['created', 'duplicate'])
    expect(createClientRecord).toHaveBeenCalledTimes(1)
  })
  it('ignores a force argument', async () => {
    findDuplicateClient.mockResolvedValue({ clientAccountId: 'cA1', name: 'Acme' })
    const r = await setup(onlyA).call('create_clients', { agencyId: 'A', force: true, clients: [{ businessName: 'Acme' }] })
    expect(JSON.parse(r.content[0].text).rows[0].status).toBe('duplicate')
    expect(createClientRecord).not.toHaveBeenCalled()
  })
  it('marks agencyId inside a row invalid', async () => {
    const r = await setup(onlyA).call('create_clients', { agencyId: 'A', clients: [{ businessName: 'X', agencyId: 'B' }] })
    expect(JSON.parse(r.content[0].text).rows[0]).toEqual({ row: 1, name: 'X', status: 'invalid', reason: 'Unknown fields: agencyId' })
    expect(createClientRecord).not.toHaveBeenCalled()
  })
  it('refuses another agency', async () => {
    const r = await setup(onlyA).call('create_clients', { agencyId: 'B', clients: [{ businessName: 'X' }] })
    expect(text(r)).toBe(TEAM_AGENCY_REFUSAL)
    expect(createClientRecord).not.toHaveBeenCalled()
  })
  it('declares a shape of 1 to 50 clients with no force', () => {
    const shapes = new Map<string, Record<string, { safeParse: (v: unknown) => { success: boolean } }>>()
    registerTeamOnboardingTools({ tool: (n: string, _d: string, s: never) => void shapes.set(n, s) } as never, onlyA)
    const shape = shapes.get('create_clients')!
    expect(shape.force).toBeUndefined()
    expect(shape.clients.safeParse(Array.from({ length: 51 }, () => ({}))).success).toBe(false)
    expect(shape.clients.safeParse([]).success).toBe(false)
    expect(shape.clients.safeParse([{ businessName: 'X' }]).success).toBe(true)
  })
})

describe('approve_intake_submission', () => {
  it('approves as the key creator named Platform team', async () => {
    approveSubmission.mockResolvedValue({ ok: true, clientAccountId: 'new9' })
    const r = await setup(onlyA).call('approve_intake_submission', { agencyId: 'A', id: 's1', force: true })
    expect(approveSubmission).toHaveBeenCalledWith('A', 's1', { userId: 'u1', name: 'Platform team' }, { force: true })
    expect(JSON.parse(r.content[0].text)).toEqual({ clientId: 'new9' })
    expect(sendEmail).not.toHaveBeenCalled()
  })
  it('gives the refusal texts', async () => {
    approveSubmission.mockResolvedValueOnce({ ok: false, error: 'not_found' })
    expect(text(await setup(onlyA).call('approve_intake_submission', { agencyId: 'A', id: 's1' }))).toBe('Not found.')
    approveSubmission.mockResolvedValueOnce({ ok: false, error: 'already_reviewed' })
    expect(text(await setup(onlyA).call('approve_intake_submission', { agencyId: 'A', id: 's1' }))).toBe('That submission was already reviewed.')
  })
  it('gives the create_client duplicate text with its log category', async () => {
    approveSubmission.mockResolvedValue({ ok: false, duplicate: { clientAccountId: 'cA1', name: 'Acme' } })
    const r = await setup(onlyA).call('approve_intake_submission', { agencyId: 'A', id: 's1' })
    expect(r.isError).toBe(true)
    expect(text(r)).toBe('This looks like Acme (cA1). Pass force: true to create it anyway.')
    expect(logCategoryOf(r)).toBe('duplicate_client')
  })
  it('refuses another agency and a refused actor before approving', async () => {
    expect(text(await setup(onlyA).call('approve_intake_submission', { agencyId: 'B', id: 's1' }))).toBe(TEAM_AGENCY_REFUSAL)
    teamMay.mockResolvedValue(false)
    expect(text(await setup(onlyA).call('approve_intake_submission', { agencyId: 'A', id: 's1' }))).toBe(TEAM_ACTOR_REFUSAL)
    expect(approveSubmission).not.toHaveBeenCalled()
  })
})

describe('get_client_access_link', () => {
  const panel = {
    link: { url: 'https://app.test/access/secret-tok', createdAt: 'x', lastOpenedAt: null },
    items: [
      { title: 'Google Business Profile', state: 'DONE', detail: 'private detail' },
      { title: 'Search Console', state: 'WAITING', detail: null },
    ],
    summary: { done: 1, offered: 2 },
    contactEmail: 'owner@private.test',
  }
  it('issues as the key creator and returns the link and item states only', async () => {
    buildAccessPanel.mockResolvedValue(panel)
    const r = await setup(onlyA).call('get_client_access_link', { agencyId: 'A', clientId: 'cA1' })
    expect(buildAccessPanel).toHaveBeenCalledWith('A', 'cA1', { issueAs: 'u1' })
    expect(JSON.parse(r.content[0].text)).toEqual({
      url: 'https://app.test/access/secret-tok',
      done: 1,
      offered: 2,
      items: [{ title: 'Google Business Profile', state: 'DONE' }, { title: 'Search Console', state: 'WAITING' }],
    })
    expect(r.content[0].text).not.toContain('private')
    expect(sendEmail).not.toHaveBeenCalled()
  })
  it('refuses an archived client and creates no link', async () => {
    CLIENTS.push({ id: 'cA9', agencyId: 'A', status: 'ARCHIVED' })
    const r = await setup(onlyA).call('get_client_access_link', { agencyId: 'A', clientId: 'cA9' })
    expect(r.isError).toBe(true)
    expect(text(r)).toBe("That client is archived, so its access link wouldn't work.")
    expect(buildAccessPanel).not.toHaveBeenCalled()
  })
  it('refuses another agency client, a foreign agency and a refused actor', async () => {
    expect(text(await setup(onlyA).call('get_client_access_link', { agencyId: 'A', clientId: 'cB1' }))).toBe(TEAM_CLIENT_REFUSAL)
    expect(text(await setup(onlyA).call('get_client_access_link', { agencyId: 'B', clientId: 'cB1' }))).toBe(TEAM_AGENCY_REFUSAL)
    teamMay.mockResolvedValue(false)
    expect(text(await setup(onlyA).call('get_client_access_link', { agencyId: 'A', clientId: 'cA1' }))).toBe(TEAM_ACTOR_REFUSAL)
    expect(buildAccessPanel).not.toHaveBeenCalled()
  })
})

describe('get_onboarding_status', () => {
  it('lists unconnected required services and caps incomplete at 100', async () => {
    agencyChecklists.mockResolvedValue([{ agencyId: 'A', agencyName: 'Agency A', items: [{ key: 'brand', label: 'Brand', ok: true, detail: 'x' }] }])
    const clients = Array.from({ length: 130 }, (_, i) => ({
      id: `c${i}`,
      name: `C${i}`,
      complete: false,
      cells: { GOOGLE_GBP: 'MISSING', GOOGLE_GSC: 'CONNECTED', GOOGLE_GA: 'BROKEN', WEBSITE: 'CONNECTED', DRIVE: 'CONNECTED', GOOGLE_ADS: 'MISSING', LSA: 'NOT_USED' },
    }))
    clients.push({ id: 'done', name: 'Done', complete: true, cells: { GOOGLE_GBP: 'CONNECTED', GOOGLE_GSC: 'CONNECTED', GOOGLE_GA: 'CONNECTED', WEBSITE: 'CONNECTED', DRIVE: 'CONNECTED', GOOGLE_ADS: 'MISSING', LSA: 'NOT_USED' } })
    onboardingMatrix.mockResolvedValue([{ agencyId: 'A', agencyName: 'Agency A', clients }])
    const r = await setup(onlyA).call('get_onboarding_status', { agencyId: 'A' })
    const body = JSON.parse(r.content[0].text)
    expect(agencyChecklists).toHaveBeenCalledWith({ agencyId: 'A' })
    expect(onboardingMatrix).toHaveBeenCalledWith({ agencyId: 'A' })
    expect(body.agency).toEqual([{ label: 'Brand', ok: true, detail: 'x' }])
    expect(body.clients.total).toBe(131)
    expect(body.clients.complete).toBe(1)
    expect(body.clients.incomplete).toHaveLength(100)
    expect(body.clients.incomplete[0]).toEqual({
      clientId: 'c0',
      name: 'C0',
      missing: [{ service: 'Business Profile', state: 'MISSING' }, { service: 'Google Analytics', state: 'BROKEN' }],
    })
  })
  it('refuses an agency outside the key', async () => {
    expect(text(await setup(onlyA).call('get_onboarding_status', { agencyId: 'B' }))).toBe(TEAM_AGENCY_REFUSAL)
    expect(onboardingMatrix).not.toHaveBeenCalled()
  })
})
