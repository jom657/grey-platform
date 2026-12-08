const agencyFindUnique = jest.fn()
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: { agency: { findUnique: (...a: unknown[]) => agencyFindUnique(...a) } } }))
const findFirst = jest.fn()
const tenant = { clientAccount: { findFirst } }
const tenantDb = jest.fn<typeof tenant, [string]>(() => tenant)
jest.mock('@/lib/tenant/db', () => ({ tenantDb: (id: string) => tenantDb(id) }))

import { CLIENT_SCOPE_REFUSAL, assertClientInScope, loadRunContext, type RunContext } from '../run-context'
import type { AgentRunToken } from '../run-token'

const AGENCIES: Record<string, { id: string; kind: string; name: string; features: string[] }> = {
  agency_magnet: { id: 'agency_magnet', kind: 'HOUSE', name: 'House', features: [] },
  agB: { id: 'agB', kind: 'WHITE_LABEL', name: 'B Co', features: ['tool:agents', 'agent:seo'] },
}
// Clients: cM belongs to the house agency, cB and cB2 to agency B.
const CLIENT_OWNER: Record<string, string> = { cM: 'agency_magnet', cB: 'agB', cB2: 'agB' }

function tok(agencyId: string, clientAccountId: string | null, agentKey: AgentRunToken['agentKey'] = 'seo'): AgentRunToken {
  return { agencyId, clientAccountId, chatId: 'chat1', agentKey, exp: Date.now() + 60_000 }
}

beforeEach(() => {
  jest.resetAllMocks()
  tenantDb.mockImplementation(() => tenant)
  agencyFindUnique.mockImplementation(async ({ where }: { where: { id: string } }) => AGENCIES[where.id] ?? null)
  // Mimics the tenant guard: only clients of the agency the db was opened for.
  tenantDb.mockImplementation((agencyId: string) => ({
    clientAccount: {
      findFirst: (args: { where: { id: string } }) => {
        findFirst(agencyId, args)
        return Promise.resolve(CLIENT_OWNER[args.where.id] === agencyId ? { id: args.where.id } : null)
      },
    },
  }) as unknown as typeof tenant)
})

describe('loadRunContext', () => {
  it('returns the agency for an agency-level token', async () => {
    const r = await loadRunContext(tok('agB', null))
    expect(r).toEqual({ token: expect.objectContaining({ agencyId: 'agB' }), agency: { id: 'agB', kind: 'WHITE_LABEL', name: 'B Co' } })
  })

  it('house agency passes with no stored features', async () => {
    const r = await loadRunContext(tok('agency_magnet', 'cM', 'ads'))
    expect('agency' in r).toBe(true)
  })

  it('refuses when the agent is off or the agency is gone', async () => {
    expect(await loadRunContext(tok('agB', null, 'ads'))).toEqual({ error: 'This agent is off for this agency.', status: 403 })
    expect(await loadRunContext(tok('nope', null))).toEqual({ error: 'Agency not found.', status: 403 })
  })

  it('loadRunContext refuses a token whose client moved to another agency', async () => {
    const r = await loadRunContext(tok('agB', 'cM'))
    expect(r).toEqual({ error: CLIENT_SCOPE_REFUSAL, status: 403 })
    expect(findFirst).toHaveBeenCalledWith('agB', expect.objectContaining({ where: { id: 'cM' } }))
  })
})

describe('assertClientInScope', () => {
  async function ctx(t: AgentRunToken): Promise<RunContext> {
    const r = await loadRunContext(t)
    if ('error' in r) throw new Error(r.error)
    return r
  }

  it('agency-level token accepts own client, refuses foreign and missing ids with the same text', async () => {
    const c = await ctx(tok('agB', null))
    expect(await assertClientInScope(c, 'cB')).toEqual({ id: 'cB' })
    const foreign = await assertClientInScope(c, 'cM')
    const missing = await assertClientInScope(c, 'ghost')
    expect(foreign).toEqual({ error: "That client isn't available to this chat." })
    expect(missing).toEqual(foreign)
    expect(tenantDb).toHaveBeenLastCalledWith('agB')
  })

  it('client-level token refuses a sibling client', async () => {
    const c = await ctx(tok('agB', 'cB'))
    findFirst.mockClear()
    expect(await assertClientInScope(c, 'cB')).toEqual({ id: 'cB' })
    expect(await assertClientInScope(c, 'cB2')).toEqual({ error: CLIENT_SCOPE_REFUSAL })
    expect(findFirst).not.toHaveBeenCalled()
  })
})
