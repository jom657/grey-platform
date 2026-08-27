const findUnique = jest.fn()
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: { clientAccount: { findUnique: (...a: unknown[]) => findUnique(...a) } },
}))

import { getClientAccountForAutomation } from '../lookup'

beforeEach(() => jest.clearAllMocks())

describe('getClientAccountForAutomation', () => {
  it('throws when the client account does not exist', async () => {
    findUnique.mockResolvedValue(null)
    await expect(getClientAccountForAutomation('nope')).rejects.toThrow('ClientAccount not found')
  })

  it('returns website + projectId + drive on the happy path', async () => {
    findUnique.mockResolvedValue({
      businessName: 'Big Red',
      website: 'https://bigred.com',
      clientDrive: 'https://drive.google.com/x',
      project: { id: 'p1' },
    })
    const r = await getClientAccountForAutomation('c1')
    expect(r).toEqual({
      clientAccountId: 'c1',
      businessName: 'Big Red',
      website: 'https://bigred.com',
      projectId: 'p1',
      clientDrive: 'https://drive.google.com/x',
    })
  })

  it('normalises blank website to null and missing project to null', async () => {
    findUnique.mockResolvedValue({
      businessName: 'No Site Co',
      website: '   ',
      clientDrive: null,
      project: null,
    })
    const r = await getClientAccountForAutomation('c2')
    expect(r.website).toBeNull()
    expect(r.projectId).toBeNull()
  })
})
