import prisma from '@/lib/prisma'
import { agentAccessBlock, RUNNABLE_AGENT_KEYS, type RunnableAgentKey } from '@/lib/agency-agents/features'

/**
 * The agents an agency can run today, in the order SEO, Content, Ads: the runnable keys that
 * `agentAccessBlock` lets through. Sonic is never runnable yet, so it is never listed. Server-side
 * only (features.ts reaches prisma): pages compute it and pass the plain array to client components.
 */
export function enabledAgents(agency: { kind: string; features: string[] }): RunnableAgentKey[] {
  return RUNNABLE_AGENT_KEYS.filter((k) => agentAccessBlock(agency, k) === null)
}

/** The same list for an agency id (Agency is platform-only, so raw prisma). An unknown agency gets none. */
export async function loadEnabledAgents(agencyId: string): Promise<RunnableAgentKey[]> {
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { kind: true, features: true } })
  return agency ? enabledAgents(agency) : []
}
