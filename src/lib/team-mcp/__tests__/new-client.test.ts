/**
 * @jest-environment node
 */
const createClientRecord = jest.fn()
jest.mock('@/lib/clients/create', () => ({ createClientRecord: (...a: unknown[]) => createClientRecord(...a) }))
const findDuplicateClient = jest.fn()
jest.mock('@/lib/intake/submissions', () => ({ findDuplicateClient: (...a: unknown[]) => findDuplicateClient(...a) }))

import { createTeamClient } from '../new-client'

beforeEach(() => {
  jest.resetAllMocks()
  createClientRecord.mockResolvedValue({ id: 'n1', businessName: 'Fresh Co' })
  findDuplicateClient.mockResolvedValue(null)
})

describe('createTeamClient', () => {
  it('creates with the agency id and no magnet sync', async () => {
    expect(await createTeamClient('A', { businessName: 'Fresh Co' })).toEqual({ status: 'created', clientId: 'n1', name: 'Fresh Co' })
    expect(createClientRecord).toHaveBeenCalledWith(expect.objectContaining({ agencyId: 'A', businessName: 'Fresh Co' }), { syncMagnet: false })
  })
  it('names unknown fields and bad fields without values', async () => {
    expect(await createTeamClient('A', { businessName: 'X', agencyId: 'B' })).toEqual({
      status: 'invalid', reason: 'Unknown fields: agencyId', category: 'unknown_fields',
    })
    expect(await createTeamClient('A', { website: 'SECRET' })).toEqual({ status: 'invalid', reason: expect.stringContaining('businessName') })
    expect(createClientRecord).not.toHaveBeenCalled()
  })
  it('reports a duplicate unless forced', async () => {
    findDuplicateClient.mockResolvedValue({ clientAccountId: 'c1', name: 'Acme' })
    expect(await createTeamClient('A', { businessName: 'Acme' })).toEqual({ status: 'duplicate', clientId: 'c1', name: 'Acme' })
    expect((await createTeamClient('A', { businessName: 'Acme' }, { force: true })).status).toBe('created')
  })
})
