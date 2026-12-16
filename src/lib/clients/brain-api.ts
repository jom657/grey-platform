// Client AI Context (Brain) read/update for external agents (MCP). The same
// storage the Clients page editor writes (`updateClientBrain`): `brain` JSON +
// the `aiContext` markdown mirror the sidecar reads. Credentials are never
// returned and never writable here; `legacy` (imported text) is read-only.

import { revalidatePath } from 'next/cache'
import type { Prisma } from '@prisma/client'
import prisma from '@/lib/prisma'
import {
  BRAIN_LISTS,
  BRAIN_SECTIONS,
  CREDENTIALS_KEY,
  clientBrainSchema,
  computeCompleteness,
  migrateAiContextToBrain,
  parseListLines,
  parsePairLines,
  renderBrainToMarkdown,
  stampBrainChanges,
  type BrainListKey,
  type ClientBrain,
} from '@/lib/clients/brain'
import { cleanUrl } from '@/lib/clients/brain-draft'

export const SECTION_MAX_CHARS = 8000

export type BrainEdit = {
  /** Fixed section key (e.g. `voiceTone`) or label (e.g. "Voice & tone"), a list key or label (e.g. `targetKeywords`), or a custom section label. */
  section: string
  mode: 'replace' | 'append'
  content: string
}

export class BrainApiError extends Error {}

export type AiContextView = {
  clientAccountId: string
  businessName: string
  updatedAt: string | null
  completeness: { filled: number; total: number; pct: number }
  sections: { key: string; label: string; group: 'core' | 'extended' | 'marketing'; content: string }[]
  /** Structured lists. Pairs are rendered `a — b`. Edit with the list key or label; one entry per line, `keyword | url`. */
  lists: { key: BrainListKey; label: string; items: string[] }[]
  custom: { label: string; content: string }[]
  /** Unsorted imported text from the old free-form AI context. Read-only. */
  imported: string | null
}

const norm = (s: string) => s.trim().toLowerCase()

/** Per-list limits, matching `clientBrainSchema`. `a`/`b` are the first and second field of a line. */
const LIST_LIMITS: Record<BrainListKey, { max: number; aMax: number; bMax: number; aUrl?: boolean; bUrl?: boolean }> = {
  serviceAreas: { max: 50, aMax: 80, bMax: 0 },
  targetKeywords: { max: 50, aMax: 80, bMax: 500, bUrl: true },
  priorityPages: { max: 30, aMax: 500, bMax: 200, aUrl: true },
  competitorList: { max: 20, aMax: 80, bMax: 500, bUrl: true },
}

type ListItem = string | { a: string; b?: string }

function listItems(brain: ClientBrain, key: BrainListKey): ListItem[] {
  switch (key) {
    case 'serviceAreas':
      return brain.serviceAreas ?? []
    case 'targetKeywords':
      return (brain.targetKeywords ?? []).map((x) => ({ a: x.keyword, b: x.url }))
    case 'priorityPages':
      return (brain.priorityPages ?? []).map((x) => ({ a: x.url, b: x.purpose }))
    case 'competitorList':
      return (brain.competitorList ?? []).map((x) => ({ a: x.name, b: x.website }))
  }
}

function setListItems(out: ClientBrain, key: BrainListKey, items: ListItem[]) {
  const pair = (x: ListItem) => x as { a: string; b?: string }
  switch (key) {
    case 'serviceAreas':
      out.serviceAreas = items as string[]
      break
    case 'targetKeywords':
      out.targetKeywords = items.map((x) => (pair(x).b ? { keyword: pair(x).a, url: pair(x).b } : { keyword: pair(x).a }))
      break
    case 'priorityPages':
      out.priorityPages = items.map((x) => (pair(x).b ? { url: pair(x).a, purpose: pair(x).b } : { url: pair(x).a }))
      break
    case 'competitorList':
      out.competitorList = items.map((x) => (pair(x).b ? { name: pair(x).a, website: pair(x).b } : { name: pair(x).a }))
      break
  }
}

const itemKey = (x: ListItem) => (typeof x === 'string' ? x : x.a).toLowerCase()

/** Parses one edit's lines against the list's limits. Anything that doesn't fit is rejected by name, not dropped. */
function parseListEdit(key: BrainListKey, label: string, content: string): ListItem[] {
  const lim = LIST_LIMITS[key]
  if (key === 'serviceAreas') {
    for (const line of content.split(/\r?\n/)) {
      const text = line.replace(/^\s*(?:[-*•–—]|\d+[.)])\s*/, '').trim()
      if (text.length > lim.aMax) throw new BrainApiError(`List "${label}": "${text.slice(0, 40)}…" is over ${lim.aMax} characters.`)
    }
    return parseListLines(content, lim.max + 1)
  }
  const items = parsePairLines(content, lim.max + 1)
  for (const it of items) {
    if (it.a.length > lim.aMax) throw new BrainApiError(`List "${label}": "${it.a.slice(0, 40)}…" is over ${lim.aMax} characters.`)
    if (lim.aUrl && !cleanUrl(it.a, lim.aMax)) {
      throw new BrainApiError(`List "${label}": "${it.a.slice(0, 60)}" must be an http(s) URL (format: url | purpose).`)
    }
    if (it.b !== undefined) {
      if (it.b.length > lim.bMax) throw new BrainApiError(`List "${label}": the second field of "${it.a.slice(0, 40)}" is over ${lim.bMax} characters.`)
      if (lim.bUrl && !cleanUrl(it.b, lim.bMax)) {
        throw new BrainApiError(`List "${label}": "${it.b.slice(0, 60)}" must be an http(s) URL (format: name | url).`)
      }
    }
  }
  return items
}

function mergeList(current: ListItem[], key: BrainListKey, edit: BrainEdit): ListItem[] {
  const lim = LIST_LIMITS[key]
  const label = BRAIN_LISTS.find((l) => l.key === key)!.label
  const added = parseListEdit(key, label, edit.content)
  let next: ListItem[]
  if (edit.mode === 'append') {
    const seen = new Set(current.map(itemKey))
    next = [...current, ...added.filter((x) => !seen.has(itemKey(x)))]
  } else {
    next = added
  }
  if (next.length > lim.max) {
    throw new BrainApiError(`List "${label}" would have ${next.length} entries (max ${lim.max}). Remove some or use mode "replace".`)
  }
  return next
}

const renderItem = (x: ListItem) => (typeof x === 'string' ? x : x.b ? `${x.a} — ${x.b}` : x.a)

function view(clientAccountId: string, businessName: string, brain: ClientBrain): AiContextView {
  return {
    clientAccountId,
    businessName,
    updatedAt: brain.updatedAt ?? null,
    completeness: computeCompleteness(brain),
    sections: BRAIN_SECTIONS.map((s) => ({
      key: s.key,
      label: s.label,
      group: s.group,
      content: ((brain[s.group] as Record<string, string | undefined> | undefined)?.[s.key] ?? '').trim(),
    })),
    lists: BRAIN_LISTS.map((l) => ({ key: l.key, label: l.label, items: listItems(brain, l.key).map(renderItem) })),
    custom: (brain.custom ?? []).filter((c) => c.label.trim()),
    imported: brain.legacy?.trim() || null,
  }
}

function merge(current: string | undefined, edit: BrainEdit): string {
  const prev = (current ?? '').trim()
  const add = edit.content.trim()
  const next = edit.mode === 'append' && prev ? `${prev}\n\n${add}` : add
  if (next.length > SECTION_MAX_CHARS) {
    throw new BrainApiError(
      `Section "${edit.section}" would be ${next.length} characters (max ${SECTION_MAX_CHARS}). Shorten it or use mode "replace".`
    )
  }
  return next
}

/** Pure: applies edits to a copy of the brain. Credentials + legacy untouched. */
export function applyBrainEdits(brain: ClientBrain, edits: BrainEdit[]): ClientBrain {
  const out: ClientBrain = {
    ...brain,
    core: { ...brain.core },
    extended: { ...brain.extended },
    marketing: { ...brain.marketing },
    custom: (brain.custom ?? []).map((c) => ({ ...c })),
  }
  for (const edit of edits) {
    const target = norm(edit.section)
    if (!target) throw new BrainApiError('Each edit needs a section.')
    if (target === CREDENTIALS_KEY || target === 'legacy' || target === 'imported context') {
      throw new BrainApiError(`Section "${edit.section}" can't be changed through the API.`)
    }
    const list = BRAIN_LISTS.find((l) => norm(l.key) === target || norm(l.label) === target)
    if (list) {
      setListItems(out, list.key, mergeList(listItems(out, list.key), list.key, edit))
      continue
    }
    const fixed = BRAIN_SECTIONS.find((s) => norm(s.key) === target || norm(s.label) === target)
    if (fixed) {
      const bucket = out[fixed.group] as Record<string, string | undefined>
      bucket[fixed.key] = merge(bucket[fixed.key], edit)
      continue
    }
    const label = edit.section.trim()
    if (label.length > 120) throw new BrainApiError('Custom section labels are max 120 characters.')
    const existing = out.custom!.find((c) => norm(c.label) === target)
    if (existing) existing.content = merge(existing.content, edit)
    else out.custom!.push({ label, content: merge(undefined, edit) })
  }
  return out
}

async function loadBrain(clientAccountId: string) {
  const row = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { businessName: true, brain: true, aiContext: true },
  })
  if (!row) throw new BrainApiError('Client account not found. Find the clientAccountId via search_projects or get_project.')
  let brain = migrateAiContextToBrain(row.aiContext)
  if (row.brain) {
    const parsed = clientBrainSchema.safeParse(row.brain)
    if (parsed.success) brain = parsed.data
  }
  return { businessName: row.businessName, brain }
}

export async function readClientAiContext(clientAccountId: string): Promise<AiContextView> {
  const { businessName, brain } = await loadBrain(clientAccountId)
  return view(clientAccountId, businessName, brain)
}

export async function updateClientAiContextSections(
  clientAccountId: string,
  edits: BrainEdit[],
  opts: { expectedUpdatedAt?: string; by?: string; source?: 'agent' | 'intake' } = {}
): Promise<AiContextView & { changed: string[] }> {
  if (edits.length === 0) throw new BrainApiError('Pass at least one edit.')
  const { businessName, brain } = await loadBrain(clientAccountId)
  if (opts.expectedUpdatedAt !== undefined && (brain.updatedAt ?? '') !== opts.expectedUpdatedAt) {
    throw new BrainApiError(
      `The AI context changed since you read it (now updatedAt=${brain.updatedAt ?? 'never'}). Call get_client_ai_context again and re-apply your edit.`
    )
  }
  const next = applyBrainEdits(brain, edits)
  const parsed = clientBrainSchema.safeParse(next)
  if (!parsed.success) throw new BrainApiError('The edited AI context is invalid.')
  const stamped = stampBrainChanges(brain, parsed.data, opts.by ?? 'API', new Date().toISOString(), opts.source ?? 'agent')
  await prisma.clientAccount.update({
    where: { id: clientAccountId },
    data: {
      brain: stamped as unknown as Prisma.InputJsonValue,
      aiContext: renderBrainToMarkdown(stamped),
    },
  })
  try {
    revalidatePath('/analytics/clients')
  } catch {
    // Outside a request scope (scripts/tests) — nothing to revalidate.
  }
  return { ...view(clientAccountId, businessName, stamped), changed: edits.map((e) => e.section) }
}
