jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: { user: { findUnique: jest.fn() } },
}))

import { GET } from '../route'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import * as broadcaster from '@/lib/agents/skills/run-broadcaster'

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

  it.each(['website:x', 'agent-chat:x', 'website%3Ax', 'agent-chat%3Ax', '', 'r'.repeat(65)])(
    '404s for %s, which is no run id, without subscribing',
    async (runId) => {
      ;(auth as jest.Mock).mockResolvedValue({ user: { id: 'u' } })
      ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: 'ADMIN' })
      const subscribe = jest.spyOn(broadcaster, 'subscribeRun')
      const res = await GET(new Request('http://x'), ctx(runId) as never)
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ error: 'Not found' })
      expect(subscribe).not.toHaveBeenCalled()
    },
  )
})
