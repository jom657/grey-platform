import { z } from 'zod'

export const BRAIN_VERSION = 1 as const

export interface ClientBrain {
  version: 1
  core: {
    businessSnapshot?: string
    voiceTone?: string
    services?: string
    audience?: string
    dosDonts?: string
  }
  extended: {
    differentiators?: string
    competitors?: string
    reportingPrefs?: string
    keyLinks?: string
  }
  legacy?: string
  updatedAt?: string
  sourceHints?: string[]
}

const section = z.string().max(8000).optional()
export const clientBrainSchema = z.object({
  version: z.literal(1),
  core: z.object({
    businessSnapshot: section,
    voiceTone: section,
    services: section,
    audience: section,
    dosDonts: section,
  }),
  extended: z.object({
    differentiators: section,
    competitors: section,
    reportingPrefs: section,
    keyLinks: section,
  }),
  legacy: z.string().max(32768).optional(),
  updatedAt: z.string().optional(),
  sourceHints: z.array(z.string()).optional(),
}) satisfies z.ZodType<ClientBrain>

/** Ordered section metadata — the single source of truth for the editor,
 * markdown rendering, and completeness scoring. */
export const BRAIN_SECTIONS = [
  { key: 'businessSnapshot', group: 'core', label: 'Business snapshot', prompt: 'What does this client do? Where do they operate? Their website?' },
  { key: 'voiceTone', group: 'core', label: 'Voice & tone', prompt: 'How should content sound — formal, casual, punchy? Words to use or avoid?' },
  { key: 'services', group: 'core', label: 'Services & offers', prompt: 'What do they sell? Key packages or offers?' },
  { key: 'audience', group: 'core', label: 'Audience', prompt: 'Who are their customers?' },
  { key: 'dosDonts', group: 'core', label: "Do's & Don'ts", prompt: 'Anything the AI must never say or do? Forbidden topics, compliance rules?' },
  { key: 'differentiators', group: 'extended', label: 'Differentiators & proof', prompt: 'What makes them stand out? Guarantees, awards, testimonials?' },
  { key: 'competitors', group: 'extended', label: 'Competitors', prompt: 'Main competitors and how this client is positioned against them?' },
  { key: 'reportingPrefs', group: 'extended', label: 'Reporting & comms', prompt: 'How do they like updates? Cadence, who to contact, metrics they care about?' },
  { key: 'keyLinks', group: 'extended', label: 'Key links & assets', prompt: 'GBP, socials, brand assets, important URLs?' },
] as const

export function emptyBrain(): ClientBrain {
  return { version: 1, core: {}, extended: {} }
}

function sectionValue(brain: ClientBrain, group: 'core' | 'extended', key: string): string {
  const bucket = brain[group] as Record<string, string | undefined>
  return (bucket?.[key] ?? '').trim()
}

export function computeCompleteness(brain: ClientBrain): { filled: number; total: number; pct: number } {
  const total = BRAIN_SECTIONS.length
  const filled = BRAIN_SECTIONS.filter((s) => sectionValue(brain, s.group, s.key).length > 0).length
  return { filled, total, pct: Math.round((filled / total) * 100) }
}

export function renderBrainToMarkdown(brain: ClientBrain): string {
  const parts: string[] = []
  for (const s of BRAIN_SECTIONS) {
    const v = sectionValue(brain, s.group, s.key)
    if (v) parts.push(`## ${s.label}\n\n${v}`)
  }
  const legacy = (brain.legacy ?? '').trim()
  if (legacy) parts.push(`## Imported context\n\n${legacy}`)
  return parts.join('\n\n').trim()
}

export function migrateAiContextToBrain(aiContext: string | null): ClientBrain {
  const legacy = (aiContext ?? '').trim()
  return legacy ? { ...emptyBrain(), legacy } : emptyBrain()
}
