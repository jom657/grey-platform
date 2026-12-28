import prisma from '@/lib/prisma'
import { AGENTS_FEATURE } from '@/lib/agency-agents/features'

const LAUNCH_KEYS: string[] = [AGENTS_FEATURE]

function withLaunchKeys(features: readonly string[]): string[] {
  return [...new Set([...features, ...LAUNCH_KEYS])]
}

export async function agentsLaunched(): Promise<boolean> {
  const s = await prisma.systemSettings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton' }, update: {} })
  return s.agentsLaunched
}

/**
 * Sets the launch switch, then gives every agency the AI agents key. The switch goes first so an
 * agency created during the backfill already gets the key by default. The backfill is one SQL
 * statement, atomic per row, so a concurrent feature save is never overwritten with a stale copy:
 * it appends the key only where it is missing and keeps the others in order. Safe to run again.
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

/** A new agency's starting features: after launch it also gets the AI agents key. */
export async function defaultFeaturesForNewAgency(base: string[]): Promise<string[]> {
  return (await agentsLaunched()) ? withLaunchKeys(base) : base
}
