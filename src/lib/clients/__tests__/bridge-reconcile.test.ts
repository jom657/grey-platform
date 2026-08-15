const accountFindMany = jest.fn()
const clientFindMany = jest.fn()
const clientFindUnique = jest.fn()
const clientCreate = jest.fn()
const clientUpdate = jest.fn()
const userFindFirst = jest.fn()

jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    clientAccount: { findMany: (...a: unknown[]) => accountFindMany(...a) },
    client: {
      findMany: (...a: unknown[]) => clientFindMany(...a),
      findUnique: (...a: unknown[]) => clientFindUnique(...a),
      create: (...a: unknown[]) => clientCreate(...a),
      update: (...a: unknown[]) => clientUpdate(...a),
    },
    user: { findFirst: (...a: unknown[]) => userFindFirst(...a) },
  },
}))

import { reconcileClientBridges } from '../bridge'

beforeEach(() => {
  jest.clearAllMocks()
  userFindFirst.mockResolvedValue({ id: 'admin1' })
  clientFindUnique.mockResolvedValue(null) // slug never collides by default
})

const account = (o = {}) => ({
  id: 'acc1',
  businessName: 'Acme',
  contactEmail: 'j@acme.com',
  ghlLocationId: 'loc1',
  agentClient: null,
  project: { clientLinks: [] },
  ...o,
})

it('links an existing candidate by ghlLocationId (no create)', async () => {
  accountFindMany.mockResolvedValue([account()])
  clientFindMany.mockResolvedValue([
    { id: 'cl1', name: 'x', contactEmail: null, ghlLocationId: 'loc1', clientAccountId: null },
  ])
  const r = await reconcileClientBridges({ dryRun: false })
  expect(clientUpdate).toHaveBeenCalledWith({
    where: { id: 'cl1' },
    data: { clientAccountId: 'acc1' },
  })
  expect(clientCreate).not.toHaveBeenCalled()
  expect(r.linked).toEqual(['acc1'])
})

it('creates a client with a slug + admin creator when nothing matches', async () => {
  accountFindMany.mockResolvedValue([account({ businessName: 'Nomatch Co' })])
  clientFindMany.mockResolvedValue([])
  clientCreate.mockResolvedValue({ id: 'newcl' })
  const r = await reconcileClientBridges({ dryRun: false })
  const arg = clientCreate.mock.calls[0][0].data
  expect(arg).toMatchObject({
    name: 'Nomatch Co',
    slug: 'nomatch-co',
    clientAccountId: 'acc1',
    createdById: 'admin1',
  })
  expect(r.created).toEqual(['acc1'])
})

it('skips accounts that already have an agentClient (idempotent)', async () => {
  accountFindMany.mockResolvedValue([account({ agentClient: { id: 'clX' } })])
  clientFindMany.mockResolvedValue([])
  const r = await reconcileClientBridges({ dryRun: false })
  expect(r.alreadyLinked).toBe(1)
  expect(clientCreate).not.toHaveBeenCalled()
  expect(clientUpdate).not.toHaveBeenCalled()
})

it('dry-run performs no writes', async () => {
  accountFindMany.mockResolvedValue([account()])
  clientFindMany.mockResolvedValue([
    { id: 'cl1', name: 'x', contactEmail: null, ghlLocationId: 'loc1', clientAccountId: null },
  ])
  await reconcileClientBridges({ dryRun: true })
  expect(clientUpdate).not.toHaveBeenCalled()
  expect(clientCreate).not.toHaveBeenCalled()
})

it('de-collides slug on clash', async () => {
  accountFindMany.mockResolvedValue([account({ businessName: 'Acme' })])
  clientFindMany.mockResolvedValue([])
  clientFindUnique.mockResolvedValueOnce({ id: 'dup' }).mockResolvedValue(null) // 'acme' taken, 'acme-2' free
  clientCreate.mockResolvedValue({ id: 'newcl' })
  await reconcileClientBridges({ dryRun: false })
  expect(clientCreate.mock.calls[0][0].data.slug).toBe('acme-2')
})

it('records conflicts without writing', async () => {
  accountFindMany.mockResolvedValue([account()])
  clientFindMany.mockResolvedValue([
    { id: 'cl1', name: 'x', contactEmail: null, ghlLocationId: 'loc1', clientAccountId: 'otherAcc' },
  ])
  const r = await reconcileClientBridges({ dryRun: false })
  expect(r.conflicts).toHaveLength(1)
  expect(clientUpdate).not.toHaveBeenCalled()
})
