/**
 * @jest-environment node
 */
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: { agency: { findUnique: async (q: { where: { id: string } }) => AGENCIES[q.where.id] ?? null } },
}))

const AGENCIES: Record<string, { id: string; name: string }> = { A: { id: 'A', name: 'Agency A' }, B: { id: 'B', name: 'Agency B' } }
const CLIENTS = [
  { id: 'cA1', agencyId: 'A' },
  { id: 'cB1', agencyId: 'B' },
]
jest.mock('@/lib/tenant/db', () => ({
  tenantDb: (agencyId: string) => ({
    clientAccount: {
      findFirst: async (args: { where: { id: string } }) => {
        const c = CLIENTS.find((r) => r.agencyId === agencyId && r.id === args.where.id)
        return c ? { id: c.id } : null
      },
    },
  }),
}))

class FakeBrainApiError extends Error {}
const updateClientAiContextSections = jest.fn()
jest.mock('@/lib/clients/brain-api', () => ({
  BrainApiError: FakeBrainApiError,
  SECTION_MAX_CHARS: 8000,
  updateClientAiContextSections: (...a: unknown[]) => updateClientAiContextSections(...a),
}))
const applyClientAccountPatch = jest.fn()
jest.mock('@/lib/clients/update', () => ({ applyClientAccountPatch: (...a: unknown[]) => applyClientAccountPatch(...a) }))
const createClientRecord = jest.fn()
jest.mock('@/lib/clients/create', () => ({ createClientRecord: (...a: unknown[]) => createClientRecord(...a) }))
const findDuplicateClient = jest.fn()
jest.mock('@/lib/intake/submissions', () => ({ findDuplicateClient: (...a: unknown[]) => findDuplicateClient(...a) }))

import { registerTeamWriteTools } from '../write-tools'
import { TEAM_AGENCY_REFUSAL, TEAM_CLIENT_REFUSAL, type TeamContext } from '../context'

type Handler = (args: Record<string, unknown>) => Promise<{ content: { text: string }[]; isError?: boolean }>
function setup(ctx: TeamContext) {
  const tools = new Map<string, Handler>()
  registerTeamWriteTools({ tool: (name: string, _d: string, _s: unknown, h: Handler) => void tools.set(name, h) } as never, ctx)
  return { call: (name: string, args: Record<string, unknown> = {}) => tools.get(name)!(args), tools }
}
const text = (r: { content: { text: string }[] }) => r.content[0].text.replace(/^Error: /, '')
const onlyA: TeamContext = { key: { id: 'k1', name: 'A only', agencyIds: ['A'], createdById: 'u1' } }

beforeEach(() => {
  jest.clearAllMocks()
  updateClientAiContextSections.mockResolvedValue({ changed: ['voiceTone'], updatedAt: '2026-12-15T00:00:00Z' })
  applyClientAccountPatch.mockResolvedValue({ id: 'cA1', businessName: 'Acme' })
  createClientRecord.mockResolvedValue({ id: 'new1', businessName: 'Fresh Co' })
  findDuplicateClient.mockResolvedValue(null)
})

describe('registration', () => {
  it('registers the three write tools', () => {
    expect([...setup(onlyA).tools.keys()].sort()).toEqual(['create_client', 'update_client_brain', 'update_client_details'])
  })
})

describe('refusals', () => {
  it('refuses another agency client before any helper runs', async () => {
    const { call } = setup(onlyA)
    const brain = await call('update_client_brain', { agencyId: 'A', clientId: 'cB1', section: 'voiceTone', mode: 'replace', content: 'x' })
    const details = await call('update_client_details', { agencyId: 'A', clientId: 'cB1', fields: { phone: '1' } })
    expect(brain.isError).toBe(true)
    expect(text(brain)).toBe(TEAM_CLIENT_REFUSAL)
    expect(text(details)).toBe(TEAM_CLIENT_REFUSAL)
    expect(updateClientAiContextSections).not.toHaveBeenCalled()
    expect(applyClientAccountPatch).not.toHaveBeenCalled()
  })

  it('refuses an agency the key does not cover', async () => {
    const { call } = setup(onlyA)
    const r = await call('create_client', { agencyId: 'B', fields: { businessName: 'X' } })
    expect(text(r)).toBe(TEAM_AGENCY_REFUSAL)
    expect(findDuplicateClient).not.toHaveBeenCalled()
    expect(createClientRecord).not.toHaveBeenCalled()
  })
})

describe('update_client_brain', () => {
  it('passes one edit with by Platform team and source agent', async () => {
    const r = await setup(onlyA).call('update_client_brain', {
      agencyId: 'A', clientId: 'cA1', section: 'voiceTone', mode: 'append', content: 'Friendly', expectedUpdatedAt: 'T0',
    })
    expect(r.isError).toBeFalsy()
    expect(updateClientAiContextSections).toHaveBeenCalledWith(
      'cA1',
      [{ section: 'voiceTone', mode: 'append', content: 'Friendly' }],
      { expectedUpdatedAt: 'T0', by: 'Platform team', source: 'agent' },
    )
    expect(JSON.parse(text(r))).toEqual({ changed: ['voiceTone'], updatedAt: '2026-12-15T00:00:00Z' })
  })

  it('surfaces the helper refusal for credentials', async () => {
    updateClientAiContextSections.mockRejectedValue(new FakeBrainApiError('Credentials are not editable here.'))
    const r = await setup(onlyA).call('update_client_brain', { agencyId: 'A', clientId: 'cA1', section: 'credentials', mode: 'replace', content: 'x' })
    expect(r.isError).toBe(true)
    expect(text(r)).toBe('Credentials are not editable here.')
  })

  it('the conflict text names get_client, the tool that exists here', async () => {
    updateClientAiContextSections.mockRejectedValue(
      new FakeBrainApiError('The AI context changed since you read it (now updatedAt=2026-12-15T00:00:00Z). Call get_client_ai_context again and re-apply your edit.'),
    )
    const r = await setup(onlyA).call('update_client_brain', { agencyId: 'A', clientId: 'cA1', section: 'voiceTone', mode: 'replace', content: 'x', expectedUpdatedAt: 'old' })
    expect(text(r)).toBe('The AI context changed since you read it (now updatedAt=2026-12-15T00:00:00Z). Call get_client again and re-apply your edit.')
  })

  it('lets other errors throw', async () => {
    updateClientAiContextSections.mockRejectedValue(new Error('db down secret'))
    await expect(
      setup(onlyA).call('update_client_brain', { agencyId: 'A', clientId: 'cA1', section: 's', mode: 'replace', content: 'x' }),
    ).rejects.toThrow('db down secret')
  })

  it('rejects bad content without echoing it', async () => {
    const r = await setup(onlyA).call('update_client_brain', { agencyId: 'A', clientId: 'cA1', section: 's', mode: 'replace', content: '' })
    expect(r.isError).toBe(true)
    expect(updateClientAiContextSections).not.toHaveBeenCalled()
    const long = await setup(onlyA).call('update_client_brain', { agencyId: 'A', clientId: 'cA1', section: 's', mode: 'replace', content: 'z'.repeat(8001) })
    expect(long.isError).toBe(true)
    expect(text(long)).not.toContain('zzzz')
  })
})

describe('update_client_details', () => {
  it('applies a valid patch with no magnet sync or cascade', async () => {
    const r = await setup(onlyA).call('update_client_details', { agencyId: 'A', clientId: 'cA1', fields: { phone: '555' } })
    expect(r.isError).toBeFalsy()
    expect(applyClientAccountPatch).toHaveBeenCalledWith('cA1', { phone: '555' }, { syncMagnet: false, cascadeProjects: false })
  })

  it.each([
    [{ status: 'ARCHIVED' }, 'status'],
    [{ agencyId: 'B' }, 'agencyId'],
  ])('refuses %j and names the key', async (fields, key) => {
    const r = await setup(onlyA).call('update_client_details', { agencyId: 'A', clientId: 'cA1', fields })
    expect(r.isError).toBe(true)
    expect(text(r)).toBe(`Unknown fields: ${key}`)
    expect(applyClientAccountPatch).not.toHaveBeenCalled()
  })

  it('names bad fields without their values', async () => {
    const r = await setup(onlyA).call('update_client_details', { agencyId: 'A', clientId: 'cA1', fields: { phone: 'SECRET'.repeat(20) } })
    expect(r.isError).toBe(true)
    expect(text(r)).toContain('phone')
    expect(text(r)).not.toContain('SECRET')
    expect(applyClientAccountPatch).not.toHaveBeenCalled()
  })
})

describe('create_client', () => {
  it('creates with the tool agencyId and syncMagnet false', async () => {
    const r = await setup(onlyA).call('create_client', { agencyId: 'A', fields: { businessName: 'Fresh Co', website: 'https://fresh.test' } })
    expect(r.isError).toBeFalsy()
    expect(createClientRecord).toHaveBeenCalledWith(expect.objectContaining({ businessName: 'Fresh Co', agencyId: 'A' }), { syncMagnet: false })
    expect(JSON.parse(text(r))).toEqual({ id: 'new1', name: 'Fresh Co' })
  })

  it('never takes agencyId or status from fields', async () => {
    const r = await setup(onlyA).call('create_client', { agencyId: 'A', fields: { businessName: 'X', agencyId: 'B' } })
    expect(text(r)).toBe('Unknown fields: agencyId')
    const s = await setup(onlyA).call('create_client', { agencyId: 'A', fields: { businessName: 'X', status: 'ARCHIVED' } })
    expect(text(s)).toBe('Unknown fields: status')
    expect(createClientRecord).not.toHaveBeenCalled()
  })

  it('stops on a duplicate unless force', async () => {
    findDuplicateClient.mockResolvedValue({ clientAccountId: 'cA1', name: 'Acme' })
    const { call } = setup(onlyA)
    const r = await call('create_client', { agencyId: 'A', fields: { businessName: 'Acme' } })
    expect(r.isError).toBe(true)
    expect(text(r)).toBe('This looks like Acme (cA1). Pass force: true to create it anyway.')
    expect(findDuplicateClient).toHaveBeenCalledWith('A', { website: undefined, businessName: 'Acme' })
    expect(createClientRecord).not.toHaveBeenCalled()
    const forced = await call('create_client', { agencyId: 'A', fields: { businessName: 'Acme' }, force: true })
    expect(forced.isError).toBeFalsy()
    expect(createClientRecord).toHaveBeenCalledTimes(1)
  })
})
