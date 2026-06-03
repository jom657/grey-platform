/**
 * @jest-environment node
 */
import { listEmailTemplates } from '../email-templates'

// Mock prisma so we exercise the action's filter behavior, not the DB.
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    emailTemplate: {
      findMany: jest.fn(),
    },
  },
}))
jest.mock('@/lib/auth', () => ({ auth: jest.fn(async () => ({ user: { id: 'u1' } })) }))

import prisma from '@/lib/prisma'
const findManyMock = prisma.emailTemplate.findMany as jest.Mock

describe('listEmailTemplates', () => {
  beforeEach(() => findManyMock.mockReset())

  it('lists every template when onlyEnabled is false', async () => {
    findManyMock.mockResolvedValue([{ id: 't1' }, { id: 't2' }])
    const got = await listEmailTemplates({ onlyEnabled: false })
    expect(got).toHaveLength(2)
    expect(findManyMock.mock.calls[0]![0].where).toEqual({})
  })

  it('filters to enabled-only when onlyEnabled is true', async () => {
    findManyMock.mockResolvedValue([{ id: 't1' }])
    const got = await listEmailTemplates({ onlyEnabled: true })
    expect(got).toHaveLength(1)
    expect(findManyMock.mock.calls[0]![0].where).toEqual({ enabled: true })
  })

  it('defaults onlyEnabled to true when no opts passed', async () => {
    findManyMock.mockResolvedValue([])
    await listEmailTemplates()
    expect(findManyMock.mock.calls[0]![0].where).toEqual({ enabled: true })
  })

  it('orders by name ascending', async () => {
    findManyMock.mockResolvedValue([])
    await listEmailTemplates({ onlyEnabled: false })
    expect(findManyMock.mock.calls[0]![0].orderBy).toEqual({ name: 'asc' })
  })
})
