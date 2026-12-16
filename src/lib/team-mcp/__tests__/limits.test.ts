/**
 * @jest-environment node
 */
jest.mock('@/lib/agents/queue', () => ({
  getRedisConnection: () => {
    throw new Error('no redis')
  },
}))

import { resetAgentMcpRateLimitForTests } from '@/lib/agency-agents/mcp/rate-limit'
import { TEAM_AGENCY_LIMIT, TEAM_KEY_LIMIT, checkAgencyLimit } from '../limits'

beforeEach(() => resetAgentMcpRateLimitForTests())

describe('team limits', () => {
  it('has the agreed caps', () => {
    expect(TEAM_KEY_LIMIT).toEqual({ ms: 60_000, cap: 300 })
    expect(TEAM_AGENCY_LIMIT).toEqual({ ms: 60_000, cap: 60 })
  })

  it('refuses the 61st call in a minute for one agency and leaves another alone', async () => {
    for (let i = 0; i < 60; i++) expect(await checkAgencyLimit('A', 1_000)).toEqual({ ok: true })
    expect(await checkAgencyLimit('A', 1_000)).toEqual({ ok: false, retryAfterSec: 60 })
    expect(await checkAgencyLimit('B', 1_000)).toEqual({ ok: true })
    expect(await checkAgencyLimit('A', 62_000)).toEqual({ ok: true })
  })
})
