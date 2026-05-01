jest.mock('@/lib/auth', () => ({
  auth: jest.fn(),
}))
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    project: { findUnique: jest.fn() },
    user: { findUnique: jest.fn() },
  },
}))
jest.mock('next/navigation', () => ({
  redirect: jest.fn(() => {
    throw new Error('REDIRECT')
  }),
}))

import { requireProjectMembership } from '@/lib/agents/auth'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'

const mAuth = auth as jest.MockedFunction<typeof auth>
const mProjectFind = prisma.project.findUnique as jest.Mock
const mUserFind = prisma.user.findUnique as jest.Mock

beforeEach(() => {
  jest.clearAllMocks()
})

describe('requireProjectMembership', () => {
  it('redirects when no session', async () => {
    mAuth.mockResolvedValue(null as never)
    await expect(requireProjectMembership('p1')).rejects.toThrow('REDIRECT')
  })

  it('throws Project not found when project missing', async () => {
    mAuth.mockResolvedValue({ user: { id: 'u1' } } as never)
    mProjectFind.mockResolvedValue(null)
    await expect(requireProjectMembership('p1')).rejects.toThrow('Project not found')
  })

  it('throws Forbidden when user is not member and not privileged', async () => {
    mAuth.mockResolvedValue({ user: { id: 'u1' } } as never)
    mProjectFind.mockResolvedValue({
      id: 'p1',
      ownerId: 'someone-else',
      members: [{ id: 'other' }],
      clientLinks: [{ client: { id: 'c1' } }],
    })
    mUserFind.mockResolvedValue({ role: 'MEMBER' })
    await expect(requireProjectMembership('p1')).rejects.toThrow('Forbidden')
  })

  it('allows ADMIN even if not project member', async () => {
    mAuth.mockResolvedValue({ user: { id: 'u1' } } as never)
    mProjectFind.mockResolvedValue({
      id: 'p1',
      ownerId: 'someone-else',
      members: [],
      clientLinks: [{ client: { id: 'c1', name: 'Acme' } }],
    })
    mUserFind.mockResolvedValue({ role: 'ADMIN' })
    const result = await requireProjectMembership('p1')
    expect(result.userId).toBe('u1')
    expect(result.client.id).toBe('c1')
    expect(result.origin).toBe('PROJECT_TAB')
  })

  it('allows project owner', async () => {
    mAuth.mockResolvedValue({ user: { id: 'u1' } } as never)
    mProjectFind.mockResolvedValue({
      id: 'p1',
      ownerId: 'u1',
      members: [],
      clientLinks: [{ client: { id: 'c1' } }],
    })
    mUserFind.mockResolvedValue({ role: 'MEMBER' })
    const result = await requireProjectMembership('p1')
    expect(result.userId).toBe('u1')
  })

  it('allows project member', async () => {
    mAuth.mockResolvedValue({ user: { id: 'u1' } } as never)
    mProjectFind.mockResolvedValue({
      id: 'p1',
      ownerId: 'other',
      members: [{ id: 'u1' }],
      clientLinks: [{ client: { id: 'c1' } }],
    })
    mUserFind.mockResolvedValue({ role: 'MEMBER' })
    const result = await requireProjectMembership('p1')
    expect(result.userId).toBe('u1')
  })

  it('throws when no client linked', async () => {
    mAuth.mockResolvedValue({ user: { id: 'u1' } } as never)
    mProjectFind.mockResolvedValue({
      id: 'p1',
      ownerId: 'u1',
      members: [],
      clientLinks: [],
    })
    mUserFind.mockResolvedValue({ role: 'MEMBER' })
    await expect(requireProjectMembership('p1')).rejects.toThrow('No AI client linked')
  })

  it('returns first client when multiple links exist', async () => {
    mAuth.mockResolvedValue({ user: { id: 'u1' } } as never)
    mProjectFind.mockResolvedValue({
      id: 'p1',
      ownerId: 'u1',
      members: [],
      clientLinks: [{ client: { id: 'c1' } }, { client: { id: 'c2' } }],
    })
    mUserFind.mockResolvedValue({ role: 'MEMBER' })
    const result = await requireProjectMembership('p1')
    expect(result.client.id).toBe('c1')
  })
})
