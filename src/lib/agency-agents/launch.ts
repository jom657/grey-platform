import prisma from '@/lib/prisma'
import { AGENTS_FEATURE, AGENT_FEATURE_KEYS } from '@/lib/agency-agents/features'

const LAUNCH_KEYS: string[] = [AGENTS_FEATURE, ...AGENT_FEATURE_KEYS]

function withLaunchKeys(features: readonly string[]): string[] {
  return [...new Set([...features, ...LAUNCH_KEYS])]
}

export async function agentsLaunched(): Promise<boolean> {
  const s = await prisma.systemSettings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton' }, update: {} })
  return s.agentsLaunched
}

/** Sets the launch switch and gives every agency the AI agents keys. Safe to run again. */
export async function launchAgents(): Promise<{ agencies: number }> {
  const agencies = await prisma.agency.findMany({ select: { id: true, features: true } })
  await prisma.$transaction(
    agencies.map((a) => prisma.agency.update({ where: { id: a.id }, data: { features: withLaunchKeys(a.features) } })),
  )
  await prisma.systemSettings.upsert({
    where: { id: 'singleton' },
    create: { id: 'singleton', agentsLaunched: true },
    update: { agentsLaunched: true },
  })
  return { agencies: agencies.length }
}

/** A new agency's starting features: after launch it also gets the AI agents keys. */
export async function defaultFeaturesForNewAgency(base: string[]): Promise<string[]> {
  return (await agentsLaunched()) ? withLaunchKeys(base) : base
}
