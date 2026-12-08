import { z } from 'zod'
import { BRAIN_SECTIONS, type ClientBrain } from '@/lib/clients/brain'

/**
 * "Fill from website": Claude reads the client's site and drafts
 * Brain sections and lists. Nothing is saved here; the editor shows the draft with a
 * "Check this" badge and staff press Save. The model's output is untrusted (website
 * text reaches it), so every piece is validated against the Brain schema and invalid
 * pieces are dropped. A draft never carries credentials, sectionMeta, legacy or updatedAt.
 */

export type BrainDraft = Partial<
  Pick<
    ClientBrain,
    'core' | 'extended' | 'marketing' | 'serviceAreas' | 'targetKeywords' | 'priorityPages' | 'competitorList' | 'serviceList'
  >
>

type Group = 'core' | 'extended' | 'marketing'
const GROUPS: Group[] = ['core', 'extended', 'marketing']
const LIST_KEYS = ['serviceAreas', 'targetKeywords', 'priorityPages', 'competitorList', 'serviceList'] as const

const sectionSchema = z.string().max(8000)

const asObject = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null

/** Keep a string only when it fits the cap; trimmed, "" counts as missing. List items are one line and carry no `|` (the editor's separator). */
function cleanString(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined
  const s = v.replace(/[\r\n|]+/g, ' ').replace(/\s+/g, ' ').trim()
  return s && s.length <= max ? s : undefined
}

/** Only absolute http(s) URLs that parse; a prompt-injected page can't smuggle javascript: or data: links in. */
export function cleanUrl(v: unknown, max: number): string | undefined {
  const s = cleanString(v, max)
  if (!s || !/^https?:\/\//i.test(s)) return undefined
  try {
    new URL(s)
  } catch {
    return undefined
  }
  return s
}

/** Valid entries only, deduped on the primary field, capped at `max`. `opt` fields that don't fit are dropped, not the entry. */
function cleanPairs<K extends string, O extends string>(
  v: unknown,
  req: { key: K; max: number; url?: boolean },
  opt: { key: O; max: number; url?: boolean },
  max: number
): ({ [P in K]: string } & { [P in O]?: string })[] {
  const out: ({ [P in K]: string } & { [P in O]?: string })[] = []
  const seen = new Set<string>()
  if (!Array.isArray(v)) return out
  for (const raw of v) {
    const o = asObject(raw)
    if (!o) continue
    const a = req.url ? cleanUrl(o[req.key], req.max) : cleanString(o[req.key], req.max)
    if (!a || seen.has(a.toLowerCase())) continue
    seen.add(a.toLowerCase())
    const b = opt.url ? cleanUrl(o[opt.key], opt.max) : cleanString(o[opt.key], opt.max)
    out.push((b ? { [req.key]: a, [opt.key]: b } : { [req.key]: a }) as never)
    if (out.length >= max) break
  }
  return out
}

function cleanStrings(v: unknown, itemMax: number, max: number): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  if (!Array.isArray(v)) return out
  for (const raw of v) {
    const s = cleanString(raw, itemMax)
    if (!s || seen.has(s.toLowerCase())) continue
    seen.add(s.toLowerCase())
    out.push(s)
    if (out.length >= max) break
  }
  return out
}

/** The model's reply (code fences allowed) → a draft, or null when nothing usable. Picks only the allowed keys. */
export function parseFillResult(out: string): BrainDraft | null {
  const text = out.replace(/```[a-z]*/gi, '')
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  let obj: Record<string, unknown> | null
  try {
    obj = asObject(JSON.parse(text.slice(start, end + 1)))
  } catch {
    return null
  }
  if (!obj) return null

  const draft: BrainDraft = {}
  for (const g of GROUPS) {
    const src = asObject(obj[g])
    if (!src) continue
    const picked: Record<string, string> = {}
    for (const s of BRAIN_SECTIONS) {
      if (s.group !== g) continue
      const v = sectionSchema.safeParse(src[s.key])
      if (v.success && v.data.trim()) picked[s.key] = v.data.trim()
    }
    if (Object.keys(picked).length) (draft as unknown as Record<string, unknown>)[g] = picked
  }

  const areas = cleanStrings(obj.serviceAreas, 80, 50)
  if (areas.length) draft.serviceAreas = areas
  const services = cleanStrings(obj.serviceList, 80, 25)
  if (services.length) draft.serviceList = services
  const kws = cleanPairs(obj.targetKeywords, { key: 'keyword', max: 80 }, { key: 'url', max: 500, url: true }, 50)
  if (kws.length) draft.targetKeywords = kws
  const pages = cleanPairs(obj.priorityPages, { key: 'url', max: 500, url: true }, { key: 'purpose', max: 200 }, 30)
  if (pages.length) draft.priorityPages = pages
  const comps = cleanPairs(obj.competitorList, { key: 'name', max: 80 }, { key: 'website', max: 500, url: true }, 20)
  if (comps.length) draft.competitorList = comps

  return Object.keys(draft).length ? draft : null
}

const filled = (s: string | undefined) => (s ?? '').trim().length > 0

/**
 * Put a draft into a Brain (in memory). `emptyOnly` keeps every section or list that already
 * has content. Never touches credentials, sectionMeta, legacy or updatedAt.
 */
export function mergeDraft(brain: ClientBrain, draft: BrainDraft, opts: { emptyOnly: boolean }): ClientBrain {
  const next: ClientBrain = { ...brain, core: { ...brain.core }, extended: { ...brain.extended } }
  if (brain.marketing) next.marketing = { ...brain.marketing }
  for (const s of BRAIN_SECTIONS) {
    const v = (draft[s.group] as Record<string, string | undefined> | undefined)?.[s.key]
    if (!filled(v)) continue
    const bucket = (next[s.group] ??= {}) as Record<string, string | undefined>
    if (opts.emptyOnly && filled(bucket[s.key])) continue
    bucket[s.key] = v!.trim()
  }
  for (const k of LIST_KEYS) {
    const v = draft[k]
    if (!v || !v.length) continue
    if (opts.emptyOnly && (brain[k]?.length ?? 0) > 0) continue
    ;(next as unknown as Record<string, unknown>)[k] = v
  }
  return next
}
