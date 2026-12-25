import type { AgentAccess } from '@prisma/client'
import { agencyHasFeature } from '@/lib/agencies/constants'
import { ACTION_FEATURE, ACTION_FEATURE_LABEL, type ActionKind } from '@/lib/agency-agents/actions/kinds'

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

/**
 * Why an action of this kind can't be proposed or approved at this access level, or null when it can.
 * The level is the run's or the action's own, never the approver's. Kinds that belong to a tool need
 * that tool for both levels; the rest follow `agentAccessBlock`.
 */
export function actionFeatureBlock(
  agency: { kind: string; features: string[] },
  kind: ActionKind,
  access: AgentAccess,
): string | null {
  const feature = ACTION_FEATURE[kind]
  if (feature === AGENTS_FEATURE) return agentAccessBlock(agency, access)
  return agencyHasFeature(agency, feature) ? null : `${ACTION_FEATURE_LABEL[kind]} is off for this agency.`
}
