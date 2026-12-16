/**
 * @jest-environment node
 */
jest.mock('@/lib/agents/queue', () => ({
  getRedisConnection: () => {
    throw new Error('no redis')
  },
}))

import { checkAgentMcpRateLimit, resetAgentMcpRateLimitForTests } from '../mcp/rate-limit'

beforeEach(() => resetAgentMcpRateLimitForTests())

describe('checkAgentMcpRateLimit', () => {
  it('allows 120 then refuses with retryAfter', async () => {
    const t0 = 1_000_000
    for (let i = 0; i < 120; i++) expect(await checkAgentMcpRateLimit('chatA', t0 + i)).toEqual({ ok: true })
    const r = await checkAgentMcpRateLimit('chatA', t0 + 1000)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.retryAfterSec).toBeGreaterThan(0)
  })

  it('counts each chat separately and frees the window after 10 minutes', async () => {
    const t0 = 5_000_000
    for (let i = 0; i < 120; i++) await checkAgentMcpRateLimit('chatA', t0)
    expect(await checkAgentMcpRateLimit('chatB', t0)).toEqual({ ok: true })
    expect((await checkAgentMcpRateLimit('chatA', t0 + 600_001)).ok).toBe(true)
  })

  it('takes an optional limit (team MCP: 300 per 10 minutes) without changing the default', async () => {
    const t0 = 9_000_000
    const team = { ms: 600_000, cap: 300 }
    for (let i = 0; i < 300; i++) expect(await checkAgentMcpRateLimit('team-key:k1', t0 + i, team)).toEqual({ ok: true })
    const r = await checkAgentMcpRateLimit('team-key:k1', t0 + 400, team)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.retryAfterSec).toBe(600)
    expect((await checkAgentMcpRateLimit('team-key:k1', t0 + 600_001, team)).ok).toBe(true)
  })
})
