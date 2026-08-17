import prisma from '@/lib/prisma'
import {
  clientBrainSchema,
  renderBrainSections,
  renderBrainToMarkdown,
  ALL_SECTION_KEYS,
  DEFAULT_EXCLUDED_LABELS,
} from './brain'

export interface ContextProfile {
  sections?: string[]
}

/** Which sections a run injects when a profile narrows: an explicit profile uses
 * its `sections`; otherwise the whole set. (The default injection path renders
 * the whole context incl. undistributed Imported text — see buildClientContextFromBrain.) */
export function resolveSections(profile?: ContextProfile | null): string[] {
  return profile?.sections?.length ? profile.sections : ALL_SECTION_KEYS
}

/** Pure: render the client's context from a raw Brain JSON value.
 * - No profile (default): the WHOLE context — all sections PLUS the raw/Imported
 *   (undistributed) text — EXCEPT sensitive sections (Credentials), which are
 *   never injected unless explicitly named in a profile.
 * - Profile with sections: exactly those sections (may include Credentials — the
 *   explicit opt-in; excludes Imported).
 * Empty string when the value is missing or invalid. */
export function buildClientContextFromBrain(
  brainJson: unknown,
  profile?: ContextProfile | null
): string {
  if (!brainJson) return ''
  const parsed = clientBrainSchema.safeParse(brainJson)
  if (!parsed.success) return ''
  if (profile?.sections?.length) return renderBrainSections(parsed.data, profile.sections)
  return renderBrainToMarkdown(parsed.data, { exclude: DEFAULT_EXCLUDED_LABELS })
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
