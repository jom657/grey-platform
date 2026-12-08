// Client AI Context (Brain) read/update for external agents (MCP). The same
// storage the Clients page editor writes (`updateClientBrain`): `brain` JSON +
// the `aiContext` markdown mirror the sidecar reads. Credentials are never
// returned and never writable here; `legacy` (imported text) is read-only.

import { revalidatePath } from 'next/cache'
import type { Prisma } from '@prisma/client'
import prisma from '@/lib/prisma'
import {
  BRAIN_SECTIONS,
  CREDENTIALS_KEY,
  clientBrainSchema,
  computeCompleteness,
  migrateAiContextToBrain,
  renderBrainToMarkdown,
  stampBrainChanges,
  type ClientBrain,
} from '@/lib/clients/brain'

export const SECTION_MAX_CHARS = 8000

export type BrainEdit = {
  /** Fixed section key (e.g. `voiceTone`) or label (e.g. "Voice & tone"), or a custom section label. */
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
  custom: { label: string; content: string }[]
  /** Unsorted imported text from the old free-form AI context. Read-only. */
  imported: string | null
}

const norm = (s: string) => s.trim().toLowerCase()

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
  opts: { expectedUpdatedAt?: string; by?: string } = {}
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
  const stamped = stampBrainChanges(brain, parsed.data, opts.by ?? 'API', new Date().toISOString(), 'agent')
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
