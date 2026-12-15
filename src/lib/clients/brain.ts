import { z } from 'zod'

export const BRAIN_VERSION = 2 as const

/** Who wrote a section: by hand, the website fill, an agent (MCP), or an approved start form. */
export type BrainChangeSource = 'manual' | 'website' | 'agent' | 'intake'

export interface ClientBrain {
  // v1 brains stay valid; new Brains are written as v2.
  version: 1 | 2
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
  // Marketing facts the agency agents work from.
  marketing?: {
    offers?: string
    conversionGoals?: string
    brandLook?: string
    writingSamples?: string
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
  // The jobs the client performs ("Water Heater Replacement"), as a clean list.
  // Not the agency packages they buy (ClientAccount.services). Filled once by
  // src/lib/clients/service-list.ts (onboarding form → website → AI, or by hand).
  serviceList?: string[]
  serviceListSource?: 'onboarding' | 'website' | 'ai' | 'manual'
  // Structured lists (v2).
  serviceAreas?: string[]
  targetKeywords?: { keyword: string; url?: string }[]
  priorityPages?: { url: string; purpose?: string }[]
  competitorList?: { name: string; website?: string }[]
  // Who last changed a section or list, keyed by section or list key.
  sectionMeta?: Record<
    string,
    { at: string; by: string; source?: BrainChangeSource; needsReview?: boolean }
  >
}

/** Field caps for the list editors (shared by the schema and the editor's line checks). */
export const LIST_NAME_MAX = 80
export const LIST_URL_MAX = 500
export const LIST_PURPOSE_MAX = 200

const section = z.string().max(8000).optional()
export const clientBrainSchema = z.object({
  version: z.union([z.literal(1), z.literal(2)]),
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
  marketing: z
    .object({
      offers: section,
      conversionGoals: section,
      brandLook: section,
      writingSamples: section,
    })
    .optional(),
  custom: z
    .array(z.object({ label: z.string().max(120), content: z.string().max(8000) }))
    .optional(),
  credentials: z.string().max(32768).optional(),
  legacy: z.string().max(32768).optional(),
  updatedAt: z.string().optional(),
  sourceHints: z.array(z.string()).optional(),
  serviceList: z.array(z.string().max(80)).max(25).optional(),
  serviceListSource: z.enum(['onboarding', 'website', 'ai', 'manual']).optional(),
  serviceAreas: z.array(z.string().max(80)).max(50).optional(),
  targetKeywords: z
    .array(z.object({ keyword: z.string().max(LIST_NAME_MAX), url: z.string().max(LIST_URL_MAX).optional() }))
    .max(50)
    .optional(),
  priorityPages: z
    .array(z.object({ url: z.string().max(LIST_URL_MAX), purpose: z.string().max(LIST_PURPOSE_MAX).optional() }))
    .max(30)
    .optional(),
  competitorList: z
    .array(z.object({ name: z.string().max(LIST_NAME_MAX), website: z.string().max(LIST_URL_MAX).optional() }))
    .max(20)
    .optional(),
  sectionMeta: z
    .record(
      z.string(),
      z.object({
        at: z.string(),
        by: z.string(),
        source: z.enum(['manual', 'website', 'agent', 'intake']).optional(),
        needsReview: z.boolean().optional(),
      })
    )
    .optional(),
}) satisfies z.ZodType<ClientBrain>

type BrainGroup = 'core' | 'extended' | 'marketing'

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
  { key: 'offers', group: 'marketing', label: 'Offers & promotions', prompt: 'Current deals, coupons, seasonal promotions, financing?' },
  { key: 'conversionGoals', group: 'marketing', label: 'Conversion goals & CTAs', prompt: 'What should a visitor do — call, book, request a quote? Preferred calls to action?' },
  { key: 'brandLook', group: 'marketing', label: 'Brand look', prompt: 'Colors, fonts, logo rules, photo style?' },
  { key: 'writingSamples', group: 'marketing', label: 'Writing samples', prompt: 'Paste a few examples of copy that sounds right for this client.' },
] as const satisfies readonly { key: string; group: BrainGroup; label: string; prompt: string }[]

/** Structured lists (v2). Rendered after the sections, one bullet per entry. */
export const BRAIN_LISTS = [
  { key: 'serviceAreas', label: 'Service areas' },
  { key: 'targetKeywords', label: 'Target keywords' },
  { key: 'priorityPages', label: 'Priority pages' },
  { key: 'competitorList', label: 'Competitors (list)' },
] as const
export type BrainListKey = (typeof BRAIN_LISTS)[number]['key']

export function emptyBrain(): ClientBrain {
  return { version: 1, core: {}, extended: {}, marketing: {} }
}

export class BrainConflictError extends Error {
  constructor() {
    super('This Brain changed. Reload to see the latest.')
    this.name = 'BrainConflictError'
  }
}

function sectionValue(brain: ClientBrain, group: BrainGroup, key: string): string {
  const bucket = brain[group] as Record<string, string | undefined> | undefined
  return (bucket?.[key] ?? '').trim()
}

/** Bullet lines for one list; empty entries are dropped. */
function listBullets(brain: ClientBrain, key: BrainListKey): string[] {
  const join = (a?: string, b?: string) => {
    const x = (a ?? '').trim()
    if (!x) return ''
    const y = (b ?? '').trim()
    return y ? `${x} — ${y}` : x
  }
  switch (key) {
    case 'serviceAreas':
      return (brain.serviceAreas ?? []).map((s) => (s ?? '').trim()).filter(Boolean)
    case 'targetKeywords':
      return (brain.targetKeywords ?? []).map((e) => join(e?.keyword, e?.url)).filter(Boolean)
    case 'priorityPages':
      return (brain.priorityPages ?? []).map((e) => join(e?.url, e?.purpose)).filter(Boolean)
    case 'competitorList':
      return (brain.competitorList ?? []).map((e) => join(e?.name, e?.website)).filter(Boolean)
  }
}

function renderList(brain: ClientBrain, key: BrainListKey): string {
  const bullets = listBullets(brain, key)
  if (!bullets.length) return ''
  const label = BRAIN_LISTS.find((l) => l.key === key)!.label
  return `## ${label}\n\n${bullets.map((b) => `- ${b}`).join('\n')}`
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
  const total = BRAIN_SECTIONS.length + BRAIN_LISTS.length
  const filled =
    BRAIN_SECTIONS.filter((s) => sectionValue(brain, s.group, s.key).length > 0).length +
    BRAIN_LISTS.filter((l) => listBullets(brain, l.key).length > 0).length
  return { filled, total, pct: Math.round((filled / total) * 100) }
}

/** Reserved profile key for the dedicated, sensitive Credentials field. Not a
 * normal section: excluded from the default render, only injected when a profile
 * explicitly names it. */
export const CREDENTIALS_KEY = 'credentials'

/** Full markdown of the Brain: the fixed + custom sections, the structured
 * lists, then Imported. Never includes `credentials` (a separate sensitive
 * field). Used for the storage mirror and as the whole-context default
 * injection. */
export function renderBrainToMarkdown(brain: ClientBrain): string {
  const parts: string[] = []
  for (const s of collectSections(brain)) {
    if (s.content) parts.push(`## ${s.label}\n\n${s.content}`)
  }
  const list = renderServiceList(brain)
  if (list) parts.push(list)
  for (const l of BRAIN_LISTS) {
    const r = renderList(brain, l.key)
    if (r) parts.push(r)
  }
  const legacy = (brain.legacy ?? '').trim()
  if (legacy) parts.push(`## Imported context\n\n${legacy}`)
  return parts.join('\n\n').trim()
}

/** "## Services we perform" + one bullet per service; "" when the list is empty. */
export function renderServiceList(brain: ClientBrain): string {
  const items = (brain.serviceList ?? []).map((s) => s.trim()).filter(Boolean)
  return items.length ? `## Services we perform\n\n${items.map((s) => `- ${s}`).join('\n')}` : ''
}

export function migrateAiContextToBrain(aiContext: string | null): ClientBrain {
  const legacy = (aiContext ?? '').trim()
  return legacy ? { ...emptyBrain(), legacy } : emptyBrain()
}

/** All 13 section keys then the 4 list keys, in canonical order — the default
 * injected set for runs (whole Brain, minus the operational `legacy` leftover). */
export const ALL_SECTION_KEYS: string[] = [
  ...BRAIN_SECTIONS.map((s) => s.key),
  ...BRAIN_LISTS.map((l) => l.key),
]

/** The 5 Core section keys — a narrower preset an automation can opt into. */
export const CORE_SECTION_KEYS = BRAIN_SECTIONS.filter((s) => s.group === 'core').map((s) => s.key)

/** Render only the named sections (fixed by key, or custom by label) and lists
 * (by key), skipping empties. Excludes `legacy`. The reserved `credentials` key
 * renders the dedicated sensitive field — only when explicitly requested. Used
 * for selective injection into runs. */
export function renderBrainSections(brain: ClientBrain, sectionKeys: string[]): string {
  const want = new Set(sectionKeys)
  const parts: string[] = []
  for (const s of collectSections(brain)) {
    if (!want.has(s.key)) continue
    if (s.content) parts.push(`## ${s.label}\n\n${s.content}`)
  }
  // The structured list travels with the "services" section.
  if (want.has('services')) {
    const list = renderServiceList(brain)
    if (list) parts.push(list)
  }
  for (const l of BRAIN_LISTS) {
    if (!want.has(l.key)) continue
    const r = renderList(brain, l.key)
    if (r) parts.push(r)
  }
  if (want.has(CREDENTIALS_KEY)) {
    const c = (brain.credentials ?? '').trim()
    if (c) parts.push(`## Credentials\n\n${c}`)
  }
  return parts.join('\n\n').trim()
}

/** Max entries in serviceList (matches the schema cap with headroom). */
export const SERVICE_LIST_MAX = 20
const MAX_WORDS = 8
const MAX_CHARS = 70

const SMALL_WORDS = new Set(['and', 'or', 'of', 'for', 'the', 'a', 'an', 'in', 'on', 'to', 'with'])
// "water heater replacement" → "Water Heater Replacement"; existing capitals (UV, HVAC) are kept.
const titleCase = (s: string) =>
  s.replace(/[A-Za-z][\w']*/g, (w: string, i: number) =>
    i > 0 && SMALL_WORDS.has(w.toLowerCase()) ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1)
  )

/**
 * Text → service names: split on new lines, commas, semicolons, bullets and
 * numbering; trim, dedupe (case-insensitive), cap. Entries that read like
 * sentences (too long) are dropped, so a prose answer yields nothing.
 */
export function parseServiceLines(text: string): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of text.split(/[\n,;•|]+|\s+\/\s+/)) {
    const s = raw
      .replace(/^\s*(?:[-*–—]|\d+[.)])\s*/, '')
      .replace(/[.!:]+$/, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (s.length < 3 || s.length > MAX_CHARS || s.split(' ').length > MAX_WORDS) continue
    const key = s.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(titleCase(s))
    if (out.length >= SERVICE_LIST_MAX) break
  }
  return out
}

export const BULLET_PREFIX = /^\s*(?:[-*•–—]|\d+[.)])\s*/
const MAX_ITEM_CHARS = 80

/** One entry per line, split on the first `|` into { a, b }: strips bullets and
 * numbering, trims, drops blanks, dedupes on `a` (case-insensitive), caps at
 * `max`. `b` is omitted when empty. */
export function parsePairLines(text: string, max: number): { a: string; b?: string }[] {
  const out: { a: string; b?: string }[] = []
  const seen = new Set<string>()
  for (const line of text.split(/\r?\n/)) {
    const stripped = line.replace(BULLET_PREFIX, '')
    const bar = stripped.indexOf('|')
    const a = (bar === -1 ? stripped : stripped.slice(0, bar)).trim()
    const b = bar === -1 ? '' : stripped.slice(bar + 1).trim()
    if (!a) continue
    const key = a.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(b ? { a, b } : { a })
    if (out.length >= max) break
  }
  return out
}

/** One value per line: strips bullets and numbering, trims, drops blanks and
 * entries over 80 chars, dedupes case-insensitively, caps at `max`. Does not
 * change case. */
export function parseListLines(text: string, max: number): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const line of text.split(/\r?\n/)) {
    const s = line.replace(BULLET_PREFIX, '').replace(/\s+/g, ' ').trim()
    if (!s || s.length > MAX_ITEM_CHARS) continue
    const key = s.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(s)
    if (out.length >= max) break
  }
  return out
}

/** Returns `next` as a v2 Brain with `updatedAt: at` and `sectionMeta` stamped
 * for every fixed section or list whose value differs from `prev`. Unchanged
 * keys keep their old meta; any change clears `needsReview`. Custom sections
 * are not tracked. */
export function stampBrainChanges(
  prev: ClientBrain,
  next: ClientBrain,
  by: string,
  at: string,
  source: BrainChangeSource = 'manual'
): ClientBrain {
  const meta: NonNullable<ClientBrain['sectionMeta']> = { ...(prev.sectionMeta ?? {}), ...(next.sectionMeta ?? {}) }
  const mark = (key: string) => {
    meta[key] = { at, by, source }
  }
  for (const s of BRAIN_SECTIONS) {
    if (sectionValue(prev, s.group, s.key) !== sectionValue(next, s.group, s.key)) mark(s.key)
  }
  for (const l of BRAIN_LISTS) {
    if (JSON.stringify(prev[l.key] ?? []) !== JSON.stringify(next[l.key] ?? [])) mark(l.key)
  }
  return { ...next, version: BRAIN_VERSION, updatedAt: at, sectionMeta: meta }
}

/** Saving by hand clears every "check this" flag, edited section or not (only the bulk fill sets them). Keeps by/at/source. */
export function clearReviewFlags(brain: ClientBrain): ClientBrain {
  if (!brain.sectionMeta) return brain
  const meta: NonNullable<ClientBrain['sectionMeta']> = {}
  for (const [k, m] of Object.entries(brain.sectionMeta)) {
    const { needsReview: _drop, ...rest } = m
    void _drop
    meta[k] = rest
  }
  return { ...brain, sectionMeta: meta }
}
