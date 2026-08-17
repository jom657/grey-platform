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
  // User-defined, freely-named sections (per client). Referenced by `label`.
  custom?: { label: string; content: string }[]
  // Dedicated, SENSITIVE field (SSH, logins, keys). Never injected by default —
  // only when an automation profile explicitly names the `credentials` key.
  // Kept out of `custom` on purpose.
  credentials?: string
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
  custom: z
    .array(z.object({ label: z.string().max(120), content: z.string().max(8000) }))
    .optional(),
  credentials: z.string().max(32768).optional(),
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

/** Unified render list: the fixed sections (keyed by their `key`) followed by
 * the client's custom sections (keyed by their trimmed `label`). Custom entries
 * with a blank label are dropped. Used by both renderers. */
function collectSections(brain: ClientBrain): { key: string; label: string; content: string }[] {
  const out: { key: string; label: string; content: string }[] = []
  for (const s of BRAIN_SECTIONS) {
    out.push({ key: s.key, label: s.label, content: sectionValue(brain, s.group, s.key) })
  }
  for (const c of brain.custom ?? []) {
    const label = (c.label ?? '').trim()
    if (!label) continue
    out.push({ key: label, label, content: (c.content ?? '').trim() })
  }
  return out
}

export function computeCompleteness(brain: ClientBrain): { filled: number; total: number; pct: number } {
  const total = BRAIN_SECTIONS.length
  const filled = BRAIN_SECTIONS.filter((s) => sectionValue(brain, s.group, s.key).length > 0).length
  return { filled, total, pct: Math.round((filled / total) * 100) }
}

/** Reserved profile key for the dedicated, sensitive Credentials field. Not a
 * normal section: excluded from the default render, only injected when a profile
 * explicitly names it. */
export const CREDENTIALS_KEY = 'credentials'

/** Full markdown of the Brain: the fixed + custom sections then Imported.
 * Never includes `credentials` (a separate sensitive field). Used for the
 * storage mirror and as the whole-context default injection. */
export function renderBrainToMarkdown(brain: ClientBrain): string {
  const parts: string[] = []
  for (const s of collectSections(brain)) {
    if (s.content) parts.push(`## ${s.label}\n\n${s.content}`)
  }
  const legacy = (brain.legacy ?? '').trim()
  if (legacy) parts.push(`## Imported context\n\n${legacy}`)
  return parts.join('\n\n').trim()
}

export function migrateAiContextToBrain(aiContext: string | null): ClientBrain {
  const legacy = (aiContext ?? '').trim()
  return legacy ? { ...emptyBrain(), legacy } : emptyBrain()
}

/** All 9 section keys, in canonical order — the default injected set for runs
 * (whole Brain, minus the operational `legacy` leftover). */
export const ALL_SECTION_KEYS = BRAIN_SECTIONS.map((s) => s.key)

/** The 5 Core section keys — a narrower preset an automation can opt into. */
export const CORE_SECTION_KEYS = BRAIN_SECTIONS.filter((s) => s.group === 'core').map((s) => s.key)

/** Render only the named sections (fixed by key, or custom by label), skipping
 * empties. Excludes `legacy`. The reserved `credentials` key renders the
 * dedicated sensitive field — only when explicitly requested. Used for
 * selective injection into runs. */
export function renderBrainSections(brain: ClientBrain, sectionKeys: string[]): string {
  const want = new Set(sectionKeys)
  const parts: string[] = []
  for (const s of collectSections(brain)) {
    if (!want.has(s.key)) continue
    if (s.content) parts.push(`## ${s.label}\n\n${s.content}`)
  }
  if (want.has(CREDENTIALS_KEY)) {
    const c = (brain.credentials ?? '').trim()
    if (c) parts.push(`## Credentials\n\n${c}`)
  }
  return parts.join('\n\n').trim()
}
