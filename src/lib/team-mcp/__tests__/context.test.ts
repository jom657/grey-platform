/**
 * @jest-environment node
 */
const agencyFindUnique = jest.fn()
const agencyFindMany = jest.fn()
const clientGroupBy = jest.fn()
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    agency: { findUnique: (...a: unknown[]) => agencyFindUnique(...a), findMany: (...a: unknown[]) => agencyFindMany(...a) },
    clientAccount: { groupBy: (...a: unknown[]) => clientGroupBy(...a) },
  },
}))
const tenantDbFor = jest.fn()
const clientFindFirst = jest.fn()
jest.mock('@/lib/tenant/db', () => ({
  tenantDb: (agencyId: string) => {
    tenantDbFor(agencyId)
    return { clientAccount: { findFirst: (...a: unknown[]) => clientFindFirst(agencyId, ...a) } }
  },
}))

import {
  TEAM_AGENCY_REFUSAL,
  TEAM_CLIENT_REFUSAL,
  agencyAllowed,
  assertAgency,
  assertClient,
  listAgenciesForKey,
  type TeamContext,
} from '../context'

const AGENCIES: Record<string, { id: string; name: string }> = { A: { id: 'A', name: 'Agency A' }, B: { id: 'B', name: 'Agency B' } }
// Clients by agency: cA1 belongs to A, cB1 to B. tenantDb(agencyId) only finds its own.
const CLIENTS: Record<string, string> = { cA1: 'A', cB1: 'B' }

const onlyA: TeamContext = { key: { id: 'k1', name: 'A only', agencyIds: ['A'] } }
const all: TeamContext = { key: { id: 'k2', name: 'All', agencyIds: [] } }

beforeEach(() => {
  jest.resetAllMocks()
  agencyFindUnique.mockImplementation(async (q: { where: { id: string } }) => AGENCIES[q.where.id] ?? null)
  clientFindFirst.mockImplementation(async (agencyId: string, q: { where: { id: string } }) =>
    CLIENTS[q.where.id] === agencyId ? { id: q.where.id } : null,
  )
})

describe('agencyAllowed', () => {
  it('an empty agencyIds list allows every agency; a list allows only its own', () => {
    expect(agencyAllowed(all, 'A')).toBe(true)
    expect(agencyAllowed(all, 'B')).toBe(true)
    expect(agencyAllowed(onlyA, 'A')).toBe(true)
    expect(agencyAllowed(onlyA, 'B')).toBe(false)
  })
})

describe('assertAgency', () => {
  it('a key limited to A is refused B with the shared text, without a query', async () => {
    expect(await assertAgency(onlyA, 'B')).toEqual({ error: TEAM_AGENCY_REFUSAL })
    expect(agencyFindUnique).not.toHaveBeenCalled()
  })

  it('an id that does not exist gets the same text', async () => {
    expect(await assertAgency(all, 'missing')).toEqual({ error: TEAM_AGENCY_REFUSAL })
  })

  it('an all-agency key passes for A and B', async () => {
    expect(await assertAgency(all, 'A')).toEqual({ id: 'A', name: 'Agency A' })
    expect(await assertAgency(all, 'B')).toEqual({ id: 'B', name: 'Agency B' })
    expect(await assertAgency(onlyA, 'A')).toEqual({ id: 'A', name: 'Agency A' })
  })

  it.each([[''], [undefined], [null], [42], [{}]])('refuses a non-string or empty id (%p) without a query', async (bad) => {
    expect(await assertAgency(all, bad as unknown as string)).toEqual({ error: TEAM_AGENCY_REFUSAL })
    expect(agencyFindUnique).not.toHaveBeenCalled()
  })
})

describe('assertClient', () => {
  it("refuses another agency's client and a missing client with the same text", async () => {
    expect(await assertClient(onlyA, 'A', 'cB1')).toEqual({ error: TEAM_CLIENT_REFUSAL })
    expect(await assertClient(onlyA, 'A', 'missing')).toEqual({ error: TEAM_CLIENT_REFUSAL })
    expect(tenantDbFor).toHaveBeenCalledWith('A')
    expect(tenantDbFor).not.toHaveBeenCalledWith('B')
  })

  it('returns the client when it belongs to the agency', async () => {
    expect(await assertClient(onlyA, 'A', 'cA1')).toEqual({ id: 'cA1' })
    expect(await assertClient(all, 'B', 'cB1')).toEqual({ id: 'cB1' })
    expect(clientFindFirst).toHaveBeenCalledWith('B', { where: { id: 'cB1' }, select: { id: true } })
  })

  it('checks the agency first: a key limited to A asking for B returns the agency refusal and reads no client', async () => {
    expect(await assertClient(onlyA, 'B', 'cB1')).toEqual({ error: TEAM_AGENCY_REFUSAL })
    expect(tenantDbFor).not.toHaveBeenCalled()
  })

  it.each([[''], [undefined], [7]])('refuses a non-string or empty client id (%p) without a query', async (bad) => {
    expect(await assertClient(all, 'A', bad as unknown as string)).toEqual({ error: TEAM_CLIENT_REFUSAL })
    expect(clientFindFirst).not.toHaveBeenCalled()
  })
})

describe('listAgenciesForKey', () => {
  beforeEach(() => {
    agencyFindMany.mockImplementation(async (q: { where?: { id?: { in: string[] } } }) => {
      const ids = q.where?.id?.in
      return Object.values(AGENCIES).filter((a) => !ids || ids.includes(a.id))
    })
    clientGroupBy.mockResolvedValue([{ agencyId: 'A', _count: { _all: 3 } }])
  })

  it('a key limited to A lists only A, and counts only active clients', async () => {
    expect(await listAgenciesForKey(onlyA)).toEqual([{ id: 'A', name: 'Agency A', clients: 3 }])
    expect(agencyFindMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: ['A'] } } }))
    expect(clientGroupBy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { agencyId: { in: ['A'] }, status: 'ACTIVE' } }),
    )
  })

  it('an all-agency key lists every agency; one with no clients has 0', async () => {
    expect(await listAgenciesForKey(all)).toEqual([
      { id: 'A', name: 'Agency A', clients: 3 },
      { id: 'B', name: 'Agency B', clients: 0 },
    ])
    expect(agencyFindMany.mock.calls[0][0].where).toBeUndefined()
  })
})
