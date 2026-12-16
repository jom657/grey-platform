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
jest.mock('@/lib/agency-workspace/team-access', () => ({ teamMayConnectReportingLogin: jest.fn() }))

const editPlaybookSection = jest.fn()
jest.mock('@/lib/agencies/playbook', () => ({
  PLAYBOOK_SECTION_MAX: 4000,
  PLAYBOOK_SECTIONS: ['about', 'voice', 'rules', 'deliverableFormat', 'neverDo'],
  agencyPlaybookSchema: { safeParse: () => ({ success: false }) },
  editPlaybookSection: (...a: unknown[]) => editPlaybookSection(...a),
}))
const createAgencyRecord = jest.fn()
jest.mock('@/lib/agencies/create', () => ({ createAgencyRecord: (...a: unknown[]) => createAgencyRecord(...a) }))
const readAgencyForTeam = jest.fn()
jest.mock('../agencies', () => ({ readAgencyForTeam: (...a: unknown[]) => readAgencyForTeam(...a) }))

import { registerTeamAgencyTools } from '../agency-tools'
import { TEAM_AGENCY_REFUSAL, type TeamContext } from '../context'
import { logCategoryOf } from '../log-category'

type Result = { content: { text: string }[]; isError?: boolean }
type Handler = (args: Record<string, unknown>) => Promise<Result>
function setup(ctx: TeamContext) {
  const tools = new Map<string, Handler>()
  registerTeamAgencyTools({ tool: (name: string, _d: string, _s: unknown, h: Handler) => void tools.set(name, h) } as never, ctx)
  return { call: (name: string, args: Record<string, unknown> = {}) => tools.get(name)!(args), tools }
}
const text = (r: Result) => r.content[0].text.replace(/^Error: /, '')
const onlyA: TeamContext = { key: { id: 'k1', name: 'A only', agencyIds: ['A'], createdById: 'u1' } }

beforeEach(() => {
  jest.resetAllMocks()
})

describe('get_agency', () => {
  it('refuses an agency outside the key and reads nothing', async () => {
    const r = await setup(onlyA).call('get_agency', { agencyId: 'B' })
    expect(r.isError).toBe(true)
    expect(text(r)).toBe(TEAM_AGENCY_REFUSAL)
    expect(readAgencyForTeam).not.toHaveBeenCalled()
  })
  it('returns the agency view', async () => {
    readAgencyForTeam.mockResolvedValue({ id: 'A', name: 'Agency A', hasStartFormLink: true, playbook: null })
    const r = await setup(onlyA).call('get_agency', { agencyId: 'A' })
    expect(JSON.parse(r.content[0].text)).toMatchObject({ id: 'A', hasStartFormLink: true })
  })
})

describe('update_agency_info', () => {
  const args = { agencyId: 'A', section: 'about', mode: 'append', content: ' Family run ' }
  it('refuses an agency outside the key and writes nothing', async () => {
    const r = await setup(onlyA).call('update_agency_info', { ...args, agencyId: 'B' })
    expect(text(r)).toBe(TEAM_AGENCY_REFUSAL)
    expect(editPlaybookSection).not.toHaveBeenCalled()
  })
  it('stamps Platform team and passes the trimmed content', async () => {
    editPlaybookSection.mockResolvedValue({ ok: true, updatedAt: 'now', length: 10 })
    const r = await setup(onlyA).call('update_agency_info', args)
    expect(r.isError).toBeUndefined()
    expect(editPlaybookSection).toHaveBeenCalledWith('A', 'about', 'append', 'Family run', 'Platform team', undefined)
  })
  it('too_long gives the counts and is logged as playbook_refused', async () => {
    editPlaybookSection.mockResolvedValue({ ok: false, reason: 'too_long', length: 4012 })
    const r = await setup(onlyA).call('update_agency_info', args)
    expect(r.isError).toBe(true)
    expect(text(r)).toBe('That section can hold 4,000 characters; this would make it 4,012. Shorten it or replace the section.')
    expect(logCategoryOf(r)).toBe('playbook_refused')
  })
  it('conflict says to read again', async () => {
    editPlaybookSection.mockResolvedValue({ ok: false, reason: 'conflict' })
    const r = await setup(onlyA).call('update_agency_info', args)
    expect(text(r)).toBe('Someone else just changed this. Read it again with get_agency and retry.')
  })
  it('passes expectedUpdatedAt through to the guarded edit', async () => {
    editPlaybookSection.mockResolvedValue({ ok: true, updatedAt: 'now', length: 3 })
    await setup(onlyA).call('update_agency_info', { ...args, mode: 'replace', expectedUpdatedAt: '2026-12-01T00:00:00.000Z' })
    expect(editPlaybookSection).toHaveBeenCalledWith('A', 'about', 'replace', 'Family run', 'Platform team', '2026-12-01T00:00:00.000Z')
  })
  it('needs_read tells the agent to read the agency first and is a plain refusal', async () => {
    editPlaybookSection.mockResolvedValue({ ok: false, reason: 'needs_read' })
    const r = await setup(onlyA).call('update_agency_info', { ...args, mode: 'replace' })
    expect(r.isError).toBe(true)
    expect(text(r)).toBe("Read the agency with get_agency first and pass its playbook's updatedAt as expectedUpdatedAt.")
  })
  it('not_found is the agency refusal', async () => {
    editPlaybookSection.mockResolvedValue({ ok: false, reason: 'not_found' })
    expect(text(await setup(onlyA).call('update_agency_info', args))).toBe(TEAM_AGENCY_REFUSAL)
  })
})

describe('create_agency', () => {
  const all: TeamContext = { key: { id: 'k2', name: 'All', agencyIds: [], createdById: 'u1' } }
  it("refuses a key limited to some agencies and creates nothing", async () => {
    const r = await setup(onlyA).call('create_agency', { name: 'New Co' })
    expect(r.isError).toBe(true)
    expect(text(r)).toBe("This key can't create agencies.")
    expect(createAgencyRecord).not.toHaveBeenCalled()
  })
  it('creates through the shared helper and returns the fixed next steps', async () => {
    createAgencyRecord.mockResolvedValue({ ok: true, id: 'n1' })
    const r = await setup(all).call('create_agency', { name: ' New Co ', brandName: 'New', reportEmail: 'r@n.com' })
    expect(createAgencyRecord).toHaveBeenCalledWith({ name: 'New Co', brandName: 'New', reportEmail: 'r@n.com' })
    expect(JSON.parse(r.content[0].text)).toEqual({
      id: 'n1',
      name: 'New Co',
      next: [
        'Add the reply-to address in Settings',
        'Invite the agency owner in Settings',
        'Connect their Google login',
        'Add their clients',
      ],
    })
  })
  it('returns the helper refusal', async () => {
    createAgencyRecord.mockResolvedValue({ ok: false, error: 'An agency with that name already exists' })
    const r = await setup(all).call('create_agency', { name: 'Redux' })
    expect(r.isError).toBe(true)
    expect(text(r)).toBe('An agency with that name already exists')
  })
})
