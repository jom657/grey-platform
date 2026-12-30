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
    ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: 'MEMBER', isActive: true })
    const res = await GET(new Request('http://x'), ctx('r1') as never)
    expect(res.status).toBe(403)
  })

  it('streams for admin', async () => {
    ;(auth as jest.Mock).mockResolvedValue({ user: { id: 'u' } })
    ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: 'ADMIN', isActive: true })
    const res = await GET(new Request('http://x'), ctx('r1') as never)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/event-stream')
    await res.body?.cancel()
  })

  it.each(['website:x', 'agent-chat:x', 'website%3Ax', 'agent-chat%3Ax', '', 'r'.repeat(65)])(
    '404s for %s, which is no run id, without subscribing',
    async (runId) => {
      ;(auth as jest.Mock).mockResolvedValue({ user: { id: 'u' } })
      ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: 'ADMIN', isActive: true })
      const subscribe = jest.spyOn(broadcaster, 'subscribeRun')
      const res = await GET(new Request('http://x'), ctx(runId) as never)
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ error: 'Not found' })
      expect(subscribe).not.toHaveBeenCalled()
    },
  )

  it.each([
    ['switched off', { role: 'ADMIN', isActive: false }],
    ['made a member', { role: 'MEMBER', isActive: true }],
    ['deleted', null],
  ])('closes at the next ping when the viewer is %s, and lets go', async (_case, user) => {
    jest.useFakeTimers()
    try {
      ;(auth as jest.Mock).mockResolvedValue({ user: { id: 'u' } })
      ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: 'ADMIN', isActive: true })
      const unsubscribe = jest.spyOn(broadcaster, 'unsubscribeRun')
      const reader = (await GET(new Request('http://x'), ctx('r1') as never)).body!.getReader()
      expect(new TextDecoder().decode((await reader.read()).value)).toBe('data: {"type":"subscribed","runId":"r1"}\n\n')
      ;(prisma.user.findUnique as jest.Mock).mockResolvedValue(user)
      await jest.advanceTimersByTimeAsync(25_000)
      await reader.read() // the ping that asked
      expect((await reader.read()).done).toBe(true)
      expect(unsubscribe).toHaveBeenCalledWith('r1', expect.anything())
    } finally {
      jest.useRealTimers()
    }
  })
})
