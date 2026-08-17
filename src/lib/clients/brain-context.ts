import prisma from '@/lib/prisma'
import { clientBrainSchema, renderBrainSections, ALL_SECTION_KEYS } from './brain'

export interface ContextProfile {
  sections?: string[]
}

/** Which sections a run injects: an explicit profile narrows to its `sections`;
 * otherwise the default is the whole Brain (all sections). */
export function resolveSections(profile?: ContextProfile | null): string[] {
  return profile?.sections?.length ? profile.sections : ALL_SECTION_KEYS
}

/** Pure: render the selected Brain sections from a raw JSON value. Empty string
 * when the value is missing, invalid, or has no content in the selected sections. */
export function buildClientContextFromBrain(
  brainJson: unknown,
  profile?: ContextProfile | null
): string {
  if (!brainJson) return ''
  const parsed = clientBrainSchema.safeParse(brainJson)
  if (!parsed.success) return ''
  return renderBrainSections(parsed.data, resolveSections(profile))
}

/** Fetch a client's context: selected Brain sections, falling back to the legacy
 * aiContext blob when the structured Brain is empty (no regression for clients
 * not yet migrated). Empty string when the client has neither. */
export async function buildClientContext(
  clientAccountId: string,
  profile?: ContextProfile | null
): Promise<string> {
  const row = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { brain: true, aiContext: true },
  })
  if (!row) return ''
  const fromBrain = buildClientContextFromBrain(row.brain, profile)
  if (fromBrain) return fromBrain
  return (row.aiContext ?? '').trim()
}
