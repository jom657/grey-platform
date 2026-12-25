import prisma from '@/lib/prisma'
import { agentAccessBlock } from '@/lib/agency-agents/features'

/**
 * Whether to show the AI agent for this agency: to our team always, to the agency when its switch is
 * on. Server-side only (features.ts reaches prisma): pages compute it and pass the boolean on. This
 * only decides what a screen shows; the actions check the switch themselves.
 */
export function agentAvailable(agency: { kind: string; features: string[] }, viewer: 'agency' | 'team'): boolean {
  return viewer === 'team' || agentAccessBlock(agency, 'AGENCY') === null
}

/** The same for an agency id (Agency is platform-only, so raw prisma). False for an unknown agency. */
export async function loadAgentAvailable(agencyId: string, viewer: 'agency' | 'team'): Promise<boolean> {
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { kind: true, features: true } })
  return agency !== null && agentAvailable(agency, viewer)
}
