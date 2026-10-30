jest.mock('@/lib/prisma', () => ({ __esModule: true, default: {} }))
jest.mock('@/lib/magnet/db', () => ({ isMagnetConfigured: () => false }))
jest.mock('@/lib/magnet/clients-admin', () => ({
  createMagnetClient: jest.fn(),
  updateMagnetClient: jest.fn(),
}))

import type { ClientAccount } from '@prisma/client'
import { clientAccountToMagnetPatch } from '../sync-magnet'
import { magnetClientPatchSchema } from '@/lib/magnet/clients-admin-schema'

it('carries gbpLocationIds into the magnet patch', () => {
  const account = {
    businessName: 'Acme',
    status: 'ACTIVE',
    gbpLocationIds: '123,456',
  } as unknown as ClientAccount
  expect(clientAccountToMagnetPatch(account).gbp_location_ids).toBe('123,456')
})

it('trims a blank gbp_location_ids to null', () => {
  expect(magnetClientPatchSchema.parse({ gbp_location_ids: '  ' }).gbp_location_ids).toBeNull()
})
