// Pure helpers behind the agent action cards (W3 Task 7): which buttons a card offers, its status
// chip, its kind label, and the Edit dialog's form values. No React, no server code (kinds.ts is
// client-safe), so Jest tests them directly.
import { ACTION_EDIT_FIELDS, type ActionKind } from '@/lib/agency-agents/actions/kinds'
import type { ActionStatus, ActionView } from '@/lib/agency-agents/chat-read'

/** How often a RUNNING card re-reads its action. */
export const ACTION_POLL_MS = 4_000

/** Bodies longer than this start collapsed. */
export const ACTION_BODY_PREVIEW_CHARS = 400

/** The kind chip on a card. */
export const ACTION_KIND_LABELS: Record<ActionKind, string> = {
  gbp_post: 'Business Profile post',
  gbp_review_reply: 'Review reply',
  social_post: 'Social post',
  wp_draft: 'WordPress draft',
  wp_update_draft: 'WordPress update',
  seo_fix: 'SEO fix',
  drive_save: 'Save to Drive',
  google_doc: 'Google Doc',
}

export type ActionButtons = {
  approve: boolean
  edit: boolean
  dismiss: boolean
  cancel: boolean
  approveLabel: 'Approve' | 'Approve again'
}

/**
 * Which buttons a card enables. Approve, Edit and Dismiss on PENDING and FAILED (FAILED says
 * "Approve again"); Edit only for kinds with edit fields; Cancel on DONE when the target can still be
 * cancelled. A read-only viewer gets none enabled (the card still shows them, disabled).
 */
export function actionButtons(v: Pick<ActionView, 'status' | 'actionKind' | 'canCancel'>, canWrite: boolean): ActionButtons {
  const open = canWrite && (v.status === 'PENDING' || v.status === 'FAILED')
  return {
    approve: open,
    edit: open && (ACTION_EDIT_FIELDS[v.actionKind]?.length ?? 0) > 0,
    dismiss: open,
    cancel: canWrite && v.status === 'DONE' && v.canCancel,
    approveLabel: v.status === 'FAILED' ? 'Approve again' : 'Approve',
  }
}

export type ChipTone = 'warn' | 'info' | 'good' | 'bad' | 'muted'

const CHIPS: Record<ActionStatus, { label: string; tone: ChipTone }> = {
  PENDING: { label: 'Waiting for approval', tone: 'warn' },
  RUNNING: { label: 'Running', tone: 'info' },
  DONE: { label: 'Done', tone: 'good' },
  FAILED: { label: 'Failed', tone: 'bad' },
  DISMISSED: { label: 'Dismissed', tone: 'muted' },
}

export function actionChip(status: ActionStatus): { label: string; tone: ChipTone } {
  return CHIPS[status] ?? { label: status, tone: 'muted' }
}

// ---- Edit dialog values ----------------------------------------------------------------------

export type EditValues = Record<string, string | string[]>

const pad = (n: number) => String(n).padStart(2, '0')

/** An ISO time as a `datetime-local` value in the viewer's time zone ("" when it isn't a time). */
export function toLocalInput(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** A `datetime-local` value (the viewer's time zone) as an ISO time; null when empty or not a time. */
export function fromLocalInput(local: string): string | null {
  if (!local) return null
  const d = new Date(local)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

/** The form values for a payload: one per edit field of the kind. */
export function editValues(kind: ActionKind, payload: Record<string, unknown>): EditValues {
  const values: EditValues = {}
  for (const f of ACTION_EDIT_FIELDS[kind]) {
    const v = payload[f.key]
    if (f.input === 'channels') values[f.key] = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
    else if (f.input === 'datetime') values[f.key] = typeof v === 'string' ? toLocalInput(v) : ''
    else values[f.key] = typeof v === 'string' ? v : ''
  }
  return values
}

/**
 * The payload after an edit: the stored payload (fields that aren't edited, such as the image, stay)
 * with each edit field replaced. A cleared optional field is dropped, so the payload rules see it as
 * unset; a datetime is sent as ISO.
 */
export function applyEdit(kind: ActionKind, payload: Record<string, unknown>, values: EditValues): Record<string, unknown> {
  const next: Record<string, unknown> = { ...payload }
  for (const f of ACTION_EDIT_FIELDS[kind]) {
    const v = values[f.key]
    if (f.input === 'channels') {
      next[f.key] = Array.isArray(v) ? v : []
      continue
    }
    const text = typeof v === 'string' ? v : ''
    const value = f.input === 'datetime' ? fromLocalInput(text) : text.trim() ? text : null
    if (value === null) delete next[f.key]
    else next[f.key] = value
  }
  return next
}
