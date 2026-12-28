// Pure helpers behind the agent action cards (W3 Task 7): which buttons a card offers, its status
// chip, its kind label, and the Edit dialog's form values. No React, no server code (kinds.ts is
// client-safe), so Jest tests them directly.
import { ACTION_EDIT_FIELDS, parseActionPayload, type ActionKind } from '@/lib/agency-agents/actions/kinds'
import { PROFILE_FIELDS, type ProfileField } from '@/lib/gbp/profile-patch'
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
  gbp_profile_update: 'Business Profile update',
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
 * cancelled. A read-only viewer gets none enabled (the card still shows them, disabled). Our team's
 * finished work, as an agency sees it, has none at all.
 */
export function actionButtons(
  v: Pick<ActionView, 'status' | 'actionKind' | 'canCancel' | 'byAccountTeam'>,
  canWrite: boolean,
): ActionButtons {
  const mayAct = canWrite && !v.byAccountTeam
  const open = mayAct && (v.status === 'PENDING' || v.status === 'FAILED')
  return {
    approve: open,
    edit: open && (ACTION_EDIT_FIELDS[v.actionKind]?.length ?? 0) > 0,
    dismiss: open,
    cancel: mayAct && v.status === 'DONE' && v.canCancel,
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

export function actionChip(v: Pick<ActionView, 'status' | 'byAccountTeam'>): { label: string; tone: ChipTone } {
  if (v.byAccountTeam) return { label: 'Done by your account team', tone: 'good' }
  return CHIPS[v.status] ?? { label: v.status, tone: 'muted' }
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
    // A stored time the input can't show stays as it is, so the guard reports it instead of dropping it.
    else if (f.input === 'datetime') values[f.key] = typeof v === 'string' ? toLocalInput(v) || v : ''
    else values[f.key] = typeof v === 'string' ? v : ''
  }
  return values
}

/**
 * A datetime value as staff left it. `empty`: cleared (the action then goes out when approved).
 * `invalid`: partly typed or not a time (`badInput` is the input's `validity.badInput`, set while a
 * `datetime-local` field is half filled even though its value reads ""). `valid`: a full date and time.
 */
export function timeInputState(value: string, badInput: boolean): 'empty' | 'invalid' | 'valid' {
  if (badInput) return 'invalid'
  if (!value) return 'empty'
  return fromLocalInput(value) === null ? 'invalid' : 'valid'
}

/** The time a stored payload keeps when its field is unchanged, else the field as ISO; null = cleared. */
function editedTime(stored: unknown, local: string): string | null {
  if (!local) return null
  if (typeof stored === 'string' && (toLocalInput(stored) === local || stored === local)) return stored
  // A value that isn't a time is kept as typed, so the payload rules refuse it rather than drop it.
  return fromLocalInput(local) ?? local
}

/**
 * The payload after an edit: the stored payload (fields that aren't edited, such as the image, stay)
 * with each edit field replaced. A cleared optional field is dropped, so the payload rules see it as
 * unset. A datetime is sent as ISO; an unchanged one keeps the stored value (seconds included); one
 * that isn't a time is kept as typed (never dropped).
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
    const value = f.input === 'datetime' ? editedTime(payload[f.key], text) : text.trim() ? text : null
    if (value === null) delete next[f.key]
    else next[f.key] = value
  }
  return next
}

export const TIME_INCOMPLETE = 'Finish the date and time, or clear it.'

export type EditGuard = {
  payload: Record<string, unknown>
  /** Errors shown under a field (a partly typed time). */
  fieldErrors: Record<string, string>
  /** The payload rules' refusal, as returned. */
  error: string | null
  canSave: boolean
  /** A time field is empty: the action goes out as soon as it is approved (the dialog says so). */
  postsOnApproval: boolean
}

/**
 * What the Edit dialog may save. A partly typed or invalid time blocks Save with a field error and
 * is never treated as cleared; an empty one is allowed (posts on approval). Then the same payload
 * rules the server applies (stored mode, schedule window included).
 */
export function editGuard(
  kind: ActionKind,
  stored: Record<string, unknown>,
  values: EditValues,
  badInput: Record<string, boolean>,
  now: Date,
): EditGuard {
  const fieldErrors: Record<string, string> = {}
  let postsOnApproval = false
  for (const f of ACTION_EDIT_FIELDS[kind]) {
    if (f.input !== 'datetime') continue
    const v = values[f.key]
    const state = timeInputState(typeof v === 'string' ? v : '', badInput[f.key] === true)
    if (state === 'invalid') fieldErrors[f.key] = TIME_INCOMPLETE
    else if (state === 'empty') postsOnApproval = true
  }
  const payload = applyEdit(kind, stored, values)
  const parsed = parseActionPayload(kind, payload, now, { stored: true })
  const blocked = Object.keys(fieldErrors).length > 0
  // While a time is half typed its field error says what to do; the rules' text would repeat it.
  const error = parsed.ok || blocked ? null : parsed.error
  return { payload, fieldErrors, error, canSave: !blocked && parsed.ok, postsOnApproval: postsOnApproval && !blocked }
}

// ---- Business Profile update ------------------------------------------------------------------

/** The fields ticked when the card opens: every changed field but Categories (ticking it is the confirmation). */
export function initialProfileTicks(fields: ProfileField[]): ProfileField[] {
  return fields.filter((f) => f !== 'categories')
}

/** The ticks that still count: only fields the card shows now (an edit may have taken one out). */
export function shownProfileTicks(ticked: ProfileField[], shown: readonly ProfileField[]): ProfileField[] {
  return ticked.filter((f) => shown.includes(f))
}

/** What Approve sends for the ticked fields still shown; it may be pressed once one of them is ticked. */
export function profileApproveOptions(
  ticked: ProfileField[],
  shown: readonly ProfileField[],
): {
  approval: { fields: ProfileField[]; confirmCategoryChange?: true }
  ready: boolean
} {
  const live = shownProfileTicks(ticked, shown)
  const fields = PROFILE_FIELDS.filter((f) => live.includes(f))
  return { approval: { fields, ...(fields.includes('categories') ? { confirmCategoryChange: true as const } : {}) }, ready: fields.length > 0 }
}

export type WordPart = { text: string; changed: boolean }

/** Words (with the spaces after them) marked where they differ between two texts (a word-level LCS). */
export function wordDiff(before: string, after: string): { before: WordPart[]; after: WordPart[] } {
  const words = (s: string) => s.match(/\S+\s*|\s+/g) ?? []
  const a = words(before)
  const b = words(after)
  const key = (w: string) => w.trim()
  // lcs[i][j] = longest common run of a[i..] and b[j..]
  const lcs = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i][j] = key(a[i]) === key(b[j]) ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1])
    }
  }
  const outA: WordPart[] = []
  const outB: WordPart[] = []
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && key(a[i]) === key(b[j])) {
      outA.push({ text: a[i++], changed: false })
      outB.push({ text: b[j++], changed: false })
    } else if (j < b.length && (i >= a.length || lcs[i][j + 1] >= lcs[i + 1][j])) {
      outB.push({ text: b[j++], changed: true })
    } else {
      outA.push({ text: a[i++], changed: true })
    }
  }
  return { before: outA, after: outB }
}
