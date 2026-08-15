const linkOrCreate = jest.fn()
jest.mock('../bridge', () => ({
  linkOrCreateAgentClientForAccount: (...a: unknown[]) => linkOrCreate(...a),
}))

const accountCreate = jest.fn()
const projectUpdate = jest.fn()
const accountUpdate = jest.fn()
const projectFindUnique = jest.fn()
const accountFindUnique = jest.fn()
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    project: {
      findUnique: (...a: unknown[]) => projectFindUnique(...a),
      update: (...a: unknown[]) => projectUpdate(...a),
    },
    clientAccount: {
      create: (...a: unknown[]) => accountCreate(...a),
      update: (...a: unknown[]) => accountUpdate(...a),
      findUnique: (...a: unknown[]) => accountFindUnique(...a),
    },
  },
}))
jest.mock('../sync-magnet', () => ({ syncClientAccountToMagnet: jest.fn() }))
jest.mock('@/lib/magnet/db', () => ({ isMagnetConfigured: () => false }))
jest.mock('@/lib/magnet/clients-admin', () => ({ getMagnetClient: jest.fn() }))
jest.mock('@/lib/magnet/queries', () => ({ findMagnetClientByBusinessName: jest.fn() }))

import { upsertClientAccountForProject } from '../upsert'

beforeEach(() => jest.clearAllMocks())

it('calls the bridge hook after creating a new account', async () => {
  projectFindUnique.mockResolvedValue({
    id: 'p1',
    name: 'Acme',
    kind: 'CLIENT',
    clientEmail: 'j@acme.com',
    magnetClientId: null,
    clientAccountId: null,
    overview: null,
  })
  accountCreate.mockResolvedValue({ id: 'accNew', magnetClientId: null })
  accountFindUnique.mockResolvedValue({ id: 'accNew' })
  await upsertClientAccountForProject('p1', { writeThrough: false })
  expect(linkOrCreate).toHaveBeenCalledWith('accNew')
})

it('does not throw if the bridge hook fails', async () => {
  projectFindUnique.mockResolvedValue({
    id: 'p1',
    name: 'Acme',
    kind: 'CLIENT',
    clientEmail: null,
    magnetClientId: null,
    clientAccountId: null,
    overview: null,
  })
  accountCreate.mockResolvedValue({ id: 'accNew', magnetClientId: null })
  accountFindUnique.mockResolvedValue({ id: 'accNew' })
  linkOrCreate.mockRejectedValue(new Error('boom'))
  await expect(upsertClientAccountForProject('p1', { writeThrough: false })).resolves.toMatchObject({
    created: true,
  })
})
