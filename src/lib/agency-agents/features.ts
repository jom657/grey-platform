import { agencyHasFeature } from '@/lib/agencies/features'
import { AGENT_KEYS, type AgentKey } from '@/lib/agency-agents/brain-profile'

/** Switches the whole AI agents area on for an agency. Each agent also needs its own key. */
export const AGENTS_FEATURE = 'tool:agents'

export function agentFeatureKey(k: AgentKey): `agent:${AgentKey}` {
  return `agent:${k}`
}

export const AGENT_FEATURE_KEYS = AGENT_KEYS.map(agentFeatureKey)

/**
 * Why this agency can't run this agent, or null when it can.
 *
 * Pre-launch exception (agency agents spec 2026-12-08, "launch switch"): until the
 * `agentsLaunched` switch (Plan 5) backfills `tool:agents` and the `agent:*` keys, only the
 * house agency runs agents. These keys aren't in the toggles UI or `setAgencyFeatures`' known
 * list yet, so they can't be stored for Magnet; this is the one place the house agency still
 * passes without stored keys. Remove it with the launch switch.
 */
export function agentAccessBlock(agency: { kind: string; features: string[] }, agentKey: AgentKey): string | null {
  if (agency.kind === 'HOUSE') return null
  if (!agencyHasFeature(agency, AGENTS_FEATURE)) return 'AI agents are off for this agency.'
  if (!agencyHasFeature(agency, agentFeatureKey(agentKey))) return 'This agent is off for this agency.'
  return null
}
