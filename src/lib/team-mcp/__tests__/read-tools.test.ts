/**
 * @jest-environment node
 */
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    agency: { findUnique: async (q: { where: { id: string } }) => AGENCIES[q.where.id] ?? null },
    // The real readClientAiContext loads the Brain row from here.
    clientAccount: { findUnique: async (q: { where: { id: string } }) => BRAIN_ROWS[q.where.id] ?? null },
  },
}))
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }))

const LEGACY_MARKER = 'LEGACY-MARKER-old-free-form-text'
const CRED_MARKER = 'CRED-MARKER-hunter2'
const BRAIN_ROWS: Record<string, { businessName: string; brain: unknown; aiContext: string | null }> = {
  cA1: {
    businessName: 'Acme Plumbing',
    aiContext: null,
    brain: {
      version: 2,
      core: { voiceTone: 'Friendly' },
      extended: {},
      credentials: `site: x\npassword: ${CRED_MARKER}`,
      legacy: `Old notes ${LEGACY_MARKER}`,
    },
  },
}

const AGENCIES: Record<string, { id: string; name: string }> = { A: { id: 'A', name: 'Agency A' }, B: { id: 'B', name: 'Agency B' } }
type Client = { id: string; agencyId: string; businessName: string; status: string; website: string | null; serviceArea: string | null }
const CLIENTS: Client[] = [
  { id: 'cA1', agencyId: 'A', businessName: 'Acme Plumbing', status: 'ACTIVE', website: 'https://acme.test', serviceArea: 'Austin' },
  { id: 'cA2', agencyId: 'A', businessName: 'Old Roofing', status: 'ARCHIVED', website: null, serviceArea: null },
  { id: 'cB1', agencyId: 'B', businessName: 'Bravo Co', status: 'ACTIVE', website: null, serviceArea: null },
]
const findManyArgs: Record<string, unknown>[] = []
jest.mock('@/lib/tenant/db', () => ({
  tenantDb: (agencyId: string) => ({
    clientAccount: {
      findFirst: async (args: { where: { id: string }; select?: Record<string, boolean> }) => {
        const c = CLIENTS.find((r) => r.agencyId === agencyId && r.id === args.where.id)
        if (!c) return null
        if (args.select && Object.keys(args.select).length === 1) return { id: c.id }
        return {
          id: c.id, businessName: c.businessName, website: c.website, contactName: 'Jo', contactEmail: 'jo@acme.test',
          phone: '555', address: '1 Main', serviceArea: c.serviceArea, status: c.status,
        }
      },
      findMany: async (args: { where: Record<string, unknown> }) => {
        findManyArgs.push(args)
        return CLIENTS.filter((r) => r.agencyId === agencyId)
          .filter((r) => !args.where.status || r.status === args.where.status)
          .filter((r) => {
            const q = (args.where.businessName as { contains?: string } | undefined)?.contains
            return !q || r.businessName.toLowerCase().includes(q.toLowerCase())
          })
      },
    },
  }),
}))

const listAgenciesForKey = jest.fn()
const findClientsForKey = jest.fn()
jest.mock('../context', () => ({
  ...jest.requireActual('../context'),
  findClientsForKey: (...a: unknown[]) => findClientsForKey(...a),
  listAgenciesForKey: (...a: unknown[]) => listAgenciesForKey(...a),
}))

// The REAL Brain view (brain-api's readClientAiContext), with its calls counted.
const brainReads: string[] = []
jest.mock('@/lib/clients/brain-api', () => {
  const actual = jest.requireActual('@/lib/clients/brain-api')
  return {
    ...actual,
    readClientAiContext: (id: string) => {
      brainReads.push(id)
      return actual.readClientAiContext(id)
    },
  }
})
const clientDriveRootFor = jest.fn()
jest.mock('@/lib/platform/client-drive-read', () => ({ clientDriveRootFor: (...a: unknown[]) => clientDriveRootFor(...a) }))
const listSubmissions = jest.fn()
const getSubmission = jest.fn()
jest.mock('@/lib/intake/submissions', () => ({
  listSubmissions: (...a: unknown[]) => listSubmissions(...a),
  getSubmission: (...a: unknown[]) => getSubmission(...a),
}))

import { registerTeamReadTools } from '../read-tools'
import { TEAM_AGENCY_REFUSAL, TEAM_CLIENT_REFUSAL, type TeamContext } from '../context'

type Handler = (args: Record<string, unknown>) => Promise<{ content: { text: string }[]; isError?: boolean }>
function setup(ctx: TeamContext) {
  const tools = new Map<string, Handler>()
  registerTeamReadTools({ tool: (name: string, _d: string, _s: unknown, h: Handler) => void tools.set(name, h) } as never, ctx)
  return { call: (name: string, args: Record<string, unknown> = {}) => tools.get(name)!(args), tools }
}
const text = (r: { content: { text: string }[] }) => r.content[0].text
const onlyA: TeamContext = { key: { id: 'k1', name: 'A only', agencyIds: ['A'], createdById: 'u1' } }
const all: TeamContext = { key: { id: 'k2', name: 'All', agencyIds: [], createdById: 'u1' } }

const SUB = {
  id: 's1', status: 'PENDING', businessName: 'New Biz', contactName: null, contactEmail: null,
  createdAt: '2026-12-01T00:00:00.000Z', clientAccountId: null, rejectReason: null, answers: [{ label: 'Q', value: 'secret answer' }],
}

beforeEach(() => {
  jest.resetAllMocks()
  findManyArgs.length = 0
  brainReads.length = 0
})

it('registers the six read tools', () => {
  expect([...setup(all).tools.keys()].sort()).toEqual(
    ['find_client', 'get_client', 'get_intake_submission', 'list_agencies', 'list_clients', 'list_intake_submissions'],
  )
})

describe('find_client', () => {
  it('asks for at least 2 letters', async () => {
    const r = await setup(all).call('find_client', { query: ' a ' })
    expect(r.isError).toBe(true)
    expect(text(r)).toContain("Give at least 2 letters of the client's name.")
    expect(findClientsForKey).not.toHaveBeenCalled()
  })

  it("returns the helper's rows for the trimmed query", async () => {
    const rows = [{ clientId: 'c1', name: 'Acme', website: null, status: 'ACTIVE', agencyId: 'A', agencyName: 'Agency A' }]
    findClientsForKey.mockResolvedValue({ clients: rows, more: false })
    const r = await setup(onlyA).call('find_client', { query: '  acme ' })
    expect(JSON.parse(text(r))).toEqual({ clients: rows, more: false })
    expect(findClientsForKey).toHaveBeenCalledWith(onlyA, 'acme')
  })

  it('says more: true when the helper cut the list', async () => {
    findClientsForKey.mockResolvedValue({ clients: [], more: true })
    const r = await setup(onlyA).call('find_client', { query: 'acme' })
    expect(JSON.parse(text(r)).more).toBe(true)
  })
})

describe('list_agencies', () => {
  it("returns the helper's rows", async () => {
    listAgenciesForKey.mockResolvedValue([{ id: 'A', name: 'Agency A', clients: 2 }])
    const r = await setup(onlyA).call('list_agencies')
    expect(JSON.parse(text(r))).toEqual([{ id: 'A', name: 'Agency A', clients: 2 }])
    expect(listAgenciesForKey).toHaveBeenCalledWith(onlyA)
  })
})

describe('list_clients', () => {
  it('refuses an agency the key does not cover', async () => {
    const r = await setup(onlyA).call('list_clients', { agencyId: 'B' })
    expect(r.isError).toBe(true)
    expect(text(r)).toContain(TEAM_AGENCY_REFUSAL)
    expect(findManyArgs).toHaveLength(0)
  })

  it('defaults to ACTIVE clients, up to 200, with the listed fields', async () => {
    const r = await setup(onlyA).call('list_clients', { agencyId: 'A' })
    expect(JSON.parse(text(r))).toEqual([
      { id: 'cA1', name: 'Acme Plumbing', website: 'https://acme.test', serviceArea: 'Austin', status: 'ACTIVE' },
    ])
    expect(findManyArgs[0]).toEqual(expect.objectContaining({ take: 200 }))
  })

  it('ALL returns archived too; query filters by name case-insensitively', async () => {
    const s = setup(onlyA)
    expect(JSON.parse(text(await s.call('list_clients', { agencyId: 'A', status: 'ALL' })))).toHaveLength(2)
    const q = JSON.parse(text(await s.call('list_clients', { agencyId: 'A', status: 'ALL', query: 'OLD' })))
    expect(q.map((c: { id: string }) => c.id)).toEqual(['cA2'])
  })
})

describe('get_client', () => {

  it("refuses another agency's client and never reads the Brain", async () => {
    const r = await setup(onlyA).call('get_client', { agencyId: 'A', clientId: 'cB1' })
    expect(r.isError).toBe(true)
    expect(text(r)).toContain(TEAM_CLIENT_REFUSAL)
    expect(brainReads).toHaveLength(0)
  })

  it('refuses an agency the key does not cover', async () => {
    const r = await setup(onlyA).call('get_client', { agencyId: 'B', clientId: 'cB1' })
    expect(text(r)).toContain(TEAM_AGENCY_REFUSAL)
    expect(brainReads).toHaveLength(0)
  })

  it('returns facts, the real Brain view without the imported text or credentials, and driveFolder ready', async () => {
    clientDriveRootFor.mockResolvedValue('root1')
    const r = await setup(onlyA).call('get_client', { agencyId: 'A', clientId: 'cA1' })
    const out = JSON.parse(text(r))
    expect(out.facts).toEqual({
      id: 'cA1', name: 'Acme Plumbing', website: 'https://acme.test', contactName: 'Jo', contactEmail: 'jo@acme.test',
      phone: '555', address: '1 Main', serviceArea: 'Austin', status: 'ACTIVE',
    })
    expect(out.driveFolder).toBe('ready')
    expect(out.brain.businessName).toBe('Acme Plumbing')
    expect(out.brain.sections.find((x: { key: string }) => x.key === 'voiceTone').content).toBe('Friendly')
    expect(brainReads).toEqual(['cA1'])
    const serialized = text(r)
    expect(serialized).not.toContain(LEGACY_MARKER)
    expect(serialized).not.toContain(CRED_MARKER)
    expect(out.brain).not.toHaveProperty('imported')
    expect(clientDriveRootFor).toHaveBeenCalledWith('A', 'cA1')
  })

  it('driveFolder is not_set_up when there is no root or Drive throws, without the vendor message', async () => {
    const s = setup(onlyA)
    clientDriveRootFor.mockResolvedValueOnce(null)
    expect(JSON.parse(text(await s.call('get_client', { agencyId: 'A', clientId: 'cA1' }))).driveFolder).toBe('not_set_up')
    clientDriveRootFor.mockRejectedValueOnce(new Error('googleapi invalid_grant'))
    const r = await s.call('get_client', { agencyId: 'A', clientId: 'cA1' })
    expect(JSON.parse(text(r)).driveFolder).toBe('not_set_up')
    expect(text(r)).not.toContain('invalid_grant')
  })
})

describe('intake submissions', () => {
  it('list refuses an uncovered agency', async () => {
    const r = await setup(onlyA).call('list_intake_submissions', { agencyId: 'B' })
    expect(text(r)).toContain(TEAM_AGENCY_REFUSAL)
    expect(listSubmissions).not.toHaveBeenCalled()
  })

  it('list passes agencyId and status, and leaves out answers', async () => {
    listSubmissions.mockResolvedValue([SUB])
    const r = await setup(onlyA).call('list_intake_submissions', { agencyId: 'A', status: 'PENDING' })
    expect(listSubmissions).toHaveBeenCalledWith('A', 'PENDING')
    const rows = JSON.parse(text(r))
    expect(rows[0].id).toBe('s1')
    expect(rows[0]).not.toHaveProperty('answers')
  })

  it('list with no status passes undefined', async () => {
    listSubmissions.mockResolvedValue([])
    await setup(all).call('list_intake_submissions', { agencyId: 'B' })
    expect(listSubmissions).toHaveBeenCalledWith('B', undefined)
  })

  it("get passes the tool's agencyId and returns the full row", async () => {
    getSubmission.mockResolvedValue(SUB)
    const r = await setup(onlyA).call('get_intake_submission', { agencyId: 'A', id: 's1' })
    expect(getSubmission).toHaveBeenCalledWith('A', 's1')
    expect(JSON.parse(text(r)).answers).toEqual(SUB.answers)
  })

  it('get gives Not found. for a missing or other-agency submission', async () => {
    getSubmission.mockResolvedValue(null)
    const r = await setup(onlyA).call('get_intake_submission', { agencyId: 'A', id: 'nope' })
    expect(r.isError).toBe(true)
    expect(text(r)).toBe('Error: Not found.')
  })

  it('get refuses an uncovered agency', async () => {
    const r = await setup(onlyA).call('get_intake_submission', { agencyId: 'B', id: 's1' })
    expect(text(r)).toContain(TEAM_AGENCY_REFUSAL)
    expect(getSubmission).not.toHaveBeenCalled()
  })
})
