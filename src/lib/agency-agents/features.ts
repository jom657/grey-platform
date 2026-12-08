import { agencyHasFeature } from '@/lib/agencies/features'
import { AGENT_KEYS, type AgentKey } from '@/lib/agency-agents/brain-profile'

/** Switches the whole AI agents area on for an agency. Each agent also needs its own key. */
export const AGENTS_FEATURE = 'tool:agents'

export function agentFeatureKey(k: AgentKey): `agent:${AgentKey}` {
  return `agent:${k}`
}

export const AGENT_FEATURE_KEYS = AGENT_KEYS.map(agentFeatureKey)

/** Why this agency can't run this agent, or null when it can. The house agency passes every key. */
export function agentAccessBlock(agency: { kind: string; features: string[] }, agentKey: AgentKey): string | null {
  if (!agencyHasFeature(agency, AGENTS_FEATURE)) return 'AI agents are off for this agency.'
  if (!agencyHasFeature(agency, agentFeatureKey(agentKey))) return 'This agent is off for this agency.'
  return null
}
