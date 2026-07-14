jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: { user: { findUnique: jest.fn() } },
}))

import { GET } from '../route'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'

const ctx = (runId: string) => ({ params: Promise.resolve({ runId }) })

describe('GET /api/agents/skills/runs/[runId]/events', () => {
  it('403s for non-admin', async () => {
    ;(auth as jest.Mock).mockResolvedValue({ user: { id: 'u' } })
    ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: 'MEMBER' })
    const res = await GET(new Request('http://x'), ctx('r1') as never)
    expect(res.status).toBe(403)
  })

  it('streams for admin', async () => {
    ;(auth as jest.Mock).mockResolvedValue({ user: { id: 'u' } })
    ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: 'ADMIN' })
    const res = await GET(new Request('http://x'), ctx('r1') as never)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/event-stream')
    await res.body?.cancel()
  })
})
