import { agencyHasFeature } from '@/lib/agencies/constants'
import { AGENT_KEYS, type AgentKey } from '@/lib/agency-agents/brain-profile'

/** Switches the whole AI agents area on for an agency. Each agent also needs its own key. */
export const AGENTS_FEATURE = 'tool:agents'

export function agentFeatureKey(k: AgentKey): `agent:${AgentKey}` {
  return `agent:${k}`
}

export const AGENT_FEATURE_KEYS = AGENT_KEYS.map(agentFeatureKey)

/** The agents that can run today. Sonic waits for Plan 3b. */
export const RUNNABLE_AGENT_KEYS = ['seo', 'content', 'ads'] as const
export type RunnableAgentKey = (typeof RUNNABLE_AGENT_KEYS)[number]

/**
 * Why this agency can't run this agent, or null when it can.
 *
 * The house agency always passes without stored keys (agency agents spec 2026-12-08). Other
 * agencies need `tool:agents` and the agent's own key, which the team switches in the agency's
 * features or the launch switch (`launchAgents`) grants to everyone.
 */
export function agentAccessBlock(agency: { kind: string; features: string[] }, agentKey: AgentKey): string | null {
  if (agency.kind === 'HOUSE') return null
  if (!agencyHasFeature(agency, AGENTS_FEATURE)) return 'AI agents are off for this agency.'
  if (!agencyHasFeature(agency, agentFeatureKey(agentKey))) return 'This agent is off for this agency.'
  return null
}
