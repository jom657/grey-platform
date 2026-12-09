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

/**
 * Sets the launch switch, then gives every agency the AI agents keys. The switch goes first so an
 * agency created during the backfill already gets the keys by default. The backfill is one SQL
 * statement, atomic per row, so a concurrent feature save is never overwritten with a stale copy:
 * it appends only the missing keys and keeps existing ones in order. Safe to run again.
 * Returns the number of agencies that changed.
 */
export async function launchAgents(): Promise<{ agencies: number }> {
  await prisma.systemSettings.upsert({
    where: { id: 'singleton' },
    create: { id: 'singleton', agentsLaunched: true },
    update: { agentsLaunched: true },
  })
  const agencies = await prisma.$executeRaw`
    UPDATE "Agency"
    SET "features" = "features" || ARRAY(SELECT k FROM unnest(${LAUNCH_KEYS}::text[]) AS k WHERE k <> ALL("features"))
    WHERE NOT ("features" @> ${LAUNCH_KEYS}::text[])`
  return { agencies }
}

/** A new agency's starting features: after launch it also gets the AI agents keys. */
export async function defaultFeaturesForNewAgency(base: string[]): Promise<string[]> {
  return (await agentsLaunched()) ? withLaunchKeys(base) : base
}
