// Call limits for the team agent MCP: one bucket per key (route) and one per agency across all keys (server wrapper).
import { checkAgentMcpRateLimit } from '@/lib/agency-agents/mcp/rate-limit'

export const TEAM_KEY_LIMIT = { ms: 60_000, cap: 300 } as const
export const TEAM_AGENCY_LIMIT = { ms: 60_000, cap: 60 } as const

/** Counts one call against the agency's bucket; refuses with the seconds to wait when it is full. */
export async function checkAgencyLimit(
  agencyId: string,
  nowMs: number = Date.now(),
): Promise<{ ok: true } | { ok: false; retryAfterSec: number }> {
  return checkAgentMcpRateLimit(`team-agency:${agencyId}`, nowMs, TEAM_AGENCY_LIMIT)
}
