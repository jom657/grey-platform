import type { AgentAccess } from '@prisma/client'
import { agencyHasFeature } from '@/lib/agencies/constants'

/** Switches the AI agent on for an agency. The old per-agent keys some agencies still store are ignored. */
export const AGENTS_FEATURE = 'tool:agents'

/**
 * Why the agent can't run for this agency at this access level, or null when it can.
 *
 * Our team (TEAM) and the house agency always pass. An agency needs `tool:agents`, which the team
 * switches in the agency's features or the launch switch (`launchAgents`) grants to everyone.
 */
export function agentAccessBlock(agency: { kind: string; features: string[] }, access: AgentAccess): string | null {
  if (access === 'TEAM' || agency.kind === 'HOUSE') return null
  return agencyHasFeature(agency, AGENTS_FEATURE) ? null : 'AI agents are off for this agency.'
}
