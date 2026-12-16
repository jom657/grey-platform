/**
 * @jest-environment node
 */
const agencyFindUnique = jest.fn()
const agencyFindMany = jest.fn()
const clientGroupBy = jest.fn()
const clientFindMany = jest.fn()
const userFindUnique = jest.fn()
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    agency: { findUnique: (...a: unknown[]) => agencyFindUnique(...a), findMany: (...a: unknown[]) => agencyFindMany(...a) },
    clientAccount: { groupBy: (...a: unknown[]) => clientGroupBy(...a), findMany: (...a: unknown[]) => clientFindMany(...a) },
    user: { findUnique: (...a: unknown[]) => userFindUnique(...a) },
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
  findClientsForKey,
  keyActor,
  TEAM_ACTOR_REFUSAL,
  listAgenciesForKey,
  type TeamContext,
} from '../context'

const AGENCIES: Record<string, { id: string; name: string; kind: string }> = {
  A: { id: 'A', name: 'Agency A', kind: 'WHITE_LABEL' },
  B: { id: 'B', name: 'Agency B', kind: 'HOUSE' },
}
// Clients by agency: cA1 belongs to A, cB1 to B. tenantDb(agencyId) only finds its own.
const CLIENTS: Record<string, string> = { cA1: 'A', cB1: 'B' }

const onlyA: TeamContext = { key: { id: 'k1', name: 'A only', agencyIds: ['A'], createdById: 'u1' } }
const all: TeamContext = { key: { id: 'k2', name: 'All', agencyIds: [], createdById: 'u1' } }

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

  it('an all-agency key passes for A and B, with the agency kind', async () => {
    expect(await assertAgency(all, 'A')).toEqual({ id: 'A', name: 'Agency A', kind: 'WHITE_LABEL' })
    expect(await assertAgency(all, 'B')).toEqual({ id: 'B', name: 'Agency B', kind: 'HOUSE' })
    expect(await assertAgency(onlyA, 'A')).toEqual({ id: 'A', name: 'Agency A', kind: 'WHITE_LABEL' })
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

describe('findClientsForKey', () => {
  const row = (id: string, name: string, agencyId: string, agencyName: string) => ({
    id, businessName: name, website: null, status: 'ACTIVE', agencyId, agency: { name: agencyName },
  })

  it('limits the query to the key\'s agencies; a key for every agency has no agency filter', async () => {
    clientFindMany.mockResolvedValue([])
    await findClientsForKey(onlyA, 'acme')
    expect(clientFindMany.mock.calls[0][0].where.agencyId).toEqual({ in: ['A'] })
    await findClientsForKey(all, 'acme')
    expect('agencyId' in clientFindMany.mock.calls[1][0].where).toBe(false)
  })

  it('builds one AND entry per word, each an OR over name, website and contact', async () => {
    clientFindMany.mockResolvedValue([])
    await findClientsForKey(all, 'acme plumb')
    const insensitive = (field: string, word: string) => ({ [field]: { contains: word, mode: 'insensitive' } })
    expect(clientFindMany.mock.calls[0][0].where.AND).toEqual(
      ['acme', 'plumb'].map((w) => ({
        OR: [insensitive('businessName', w), insensitive('website', w), insensitive('contactName', w)],
      })),
    )
  })

  it('takes 20, active clients first, then by name', async () => {
    clientFindMany.mockResolvedValue([])
    await findClientsForKey(all, 'acme')
    const q = clientFindMany.mock.calls[0][0]
    expect(q.take).toBe(21)
    expect(q.orderBy).toEqual([{ status: 'asc' }, { businessName: 'asc' }])
  })

  describe('as people type names', () => {
    // The words of the query as the built AND clauses show them: each is an OR of alternatives.
    const clauses = async (query: string) => {
      clientFindMany.mockResolvedValue([])
      await findClientsForKey(all, query)
      const and = clientFindMany.mock.calls[clientFindMany.mock.calls.length - 1][0].where.AND as { OR: Record<string, { contains: string }>[] }[]
      return and.map((c) => [...new Set(c.OR.map((o) => Object.values(o)[0].contains))])
    }
    it('a word ending in s also matches its apostrophe forms, straight and curly', async () => {
      expect(await clauses('joes')).toEqual([['joes', "joe's", 'joe\u2019s']])
    })
    it('a word typed with either apostrophe matches the name without it and both forms', async () => {
      expect(await clauses("Joe's")).toEqual([["joe's", 'joe\u2019s', 'joes']])
      expect(await clauses('Joe\u2019s')).toEqual([["joe's", 'joe\u2019s', 'joes']])
    })
    it('drops company suffixes when another word remains', async () => {
      expect(await clauses('Acme LLC')).toEqual([['acme']])
      expect(await clauses('Acme Plumbing Co.')).toEqual([['acme'], ['plumbing']])
      expect(await clauses('acme inc. corp company ltd')).toEqual([['acme']])
    })
    it('keeps a suffix word when it is all there is', async () => {
      expect(await clauses('LLC')).toEqual([['llc']])
      expect(await clauses('Co.')).toEqual([['co']])
    })
    it('uses at most the first 8 words', async () => {
      expect((await clauses('a1 b2 c3 d4 e5 f6 g7 h8 i9 j10')).length).toBe(8)
    })
    it('asks for 21 rows and returns more: true with 20 when it was cut', async () => {
      clientFindMany.mockResolvedValue(Array.from({ length: 21 }, (_, i) => row(`c${i}`, `Acme ${i}`, 'A', 'Agency A')))
      const res = await findClientsForKey(all, 'acme')
      expect(clientFindMany.mock.calls[0][0].take).toBe(21)
      expect(res.clients).toHaveLength(20)
      expect(res.more).toBe(true)
    })
    it('more is false when nothing was cut', async () => {
      clientFindMany.mockResolvedValue([row('c1', 'Acme', 'A', 'Agency A')])
      expect((await findClientsForKey(all, 'acme')).more).toBe(false)
    })
  })

  it('returns the same name in two agencies as two rows, each with its agency name', async () => {
    clientFindMany.mockResolvedValue([row('c1', 'Acme', 'A', 'Agency A'), row('c2', 'Acme', 'B', 'Agency B')])
    expect((await findClientsForKey(all, 'acme')).clients).toEqual([
      { clientId: 'c1', name: 'Acme', website: null, status: 'ACTIVE', agencyId: 'A', agencyName: 'Agency A' },
      { clientId: 'c2', name: 'Acme', website: null, status: 'ACTIVE', agencyId: 'B', agencyName: 'Agency B' },
    ])
  })
})

describe('keyActor', () => {
  it('an active ADMIN or MANAGER is the actor', async () => {
    userFindUnique.mockResolvedValue({ role: 'ADMIN', isActive: true })
    expect(await keyActor(all)).toEqual({ userId: 'u1' })
    userFindUnique.mockResolvedValue({ role: 'MANAGER', isActive: true })
    expect(await keyActor(all)).toEqual({ userId: 'u1' })
  })

  it('an inactive user, a MEMBER and a missing user are refused', async () => {
    userFindUnique.mockResolvedValue({ role: 'ADMIN', isActive: false })
    expect(await keyActor(all)).toEqual({ error: TEAM_ACTOR_REFUSAL })
    userFindUnique.mockResolvedValue({ role: 'MEMBER', isActive: true })
    expect(await keyActor(all)).toEqual({ error: TEAM_ACTOR_REFUSAL })
    userFindUnique.mockResolvedValue(null)
    expect(await keyActor(all)).toEqual({ error: TEAM_ACTOR_REFUSAL })
  })
})
