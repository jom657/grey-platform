'use client'

// An action an agent proposed (W3 Task 7): a Business Profile post, a review reply, a social post, a
// WordPress draft, an SEO fix, a Drive file or a Google Doc. Nothing runs until staff approve it here.
// Staff approve, edit or dismiss it; a done scheduled post can have its schedule cancelled. Every
// button is a write the server checks again (requirePortalWrite, the agent switch, the feature, the
// client, the payload); a read-only viewer sees them disabled. Our team's finished work, as an agency
// sees it (byAccountTeam), has none. Refusals are shown exactly as returned.
// While the action runs, the card re-reads it every ACTION_POLL_MS.
import { useCallback, useEffect, useState, useSyncExternalStore, type ComponentType } from 'react'
import { CalendarClock, Check, ExternalLink, Loader2, Pencil, Star, X, XCircle, Zap } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { approveAgentAction, cancelAgentActionSchedule, dismissAgentAction } from '@/actions/agency-agent-work'
import { getAgentAction } from '@/actions/agency-agent-chat'
import type { ActionKind } from '@/lib/agency-agents/actions/kinds'
import type { ActionView } from '@/lib/agency-agents/chat-read'
import { TEAM_READ_ONLY } from '@/lib/portal/read-only'
import { cn } from '@/lib/utils'
import { ACTION_BODY_PREVIEW_CHARS, ACTION_KIND_LABELS, ACTION_POLL_MS, actionButtons, actionChip, type ChipTone } from './action-state'
import { ActionEditDialog } from './ActionEditDialog'
import { AGENCY_CAN_OPEN, NEEDS_APPROVAL, isTeamOnly, type CardRights } from './chat-state'
import { CHIP, ChatTag } from './DeliverableCard'
import { ProfileResultList, ProfileUpdateBody } from './ProfileUpdateBody'

const FAILED = 'Something went wrong. Please try again.'

const TONE_CLASS: Record<ChipTone, string> = {
  warn: 'bg-[var(--warn-soft)] text-warn ring-current/25',
  info: 'bg-primary/10 text-primary ring-primary/25',
  good: 'bg-[var(--good-soft)] text-good ring-current/25',
  bad: 'bg-[var(--bad-soft)] text-bad ring-current/25',
  muted: 'bg-muted text-muted-foreground ring-border',
}

/** The options a kind's own approve body has chosen, and whether Approve may be pressed with them. */
export type ApproveOptions = { approval: unknown; ready: boolean }

export type ApproveBodyProps = {
  action: ActionView
  disabled: boolean
  onChange: (options: ApproveOptions) => void
}

/**
 * Kinds whose Approve takes options render their own body above the buttons (Task 13 adds the
 * Business Profile update one: the ticked fields and the category confirmation). The card sends the
 * body's `approval` to approveAgentAction and keeps Approve disabled until the body is `ready`.
 */
const APPROVE_BODIES: Partial<Record<ActionKind, ComponentType<ApproveBodyProps>>> = {
  gbp_profile_update: ProfileUpdateBody,
}

/** Kinds that put a file in the client's Drive when approved. */
const DRIVE_KINDS: readonly ActionKind[] = ['drive_save', 'google_doc']

type Result<T> = T | { error: string }

/** A refusal has no id (an ActionView has an `error` key of its own). */
function isRefusal<T extends object>(r: Result<T>): r is { error: string } {
  return 'error' in r && !('id' in r)
}

const subscribeNever = () => () => {}

/** False while rendering on the server and hydrating, so times are formatted in the viewer's own time zone. */
function useInBrowser(): boolean {
  return useSyncExternalStore(subscribeNever, () => true, () => false)
}

function localTime(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

/** The server's rendering before the browser takes over: plain UTC, labelled as such. */
function utcTime(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`
}

function safeLink(url: string | null): string | null {
  return url && url.startsWith('https://') ? url : null
}

/** `tag` says whose work it is; a chat leaves it out, as the line above its composer says it. */
export function ActionCard({ action, canWrite, needsApproval = false, tag = null }: { action: ActionView; tag?: string | null } & CardRights) {
  const [v, setV] = useState(action)
  const [busy, setBusy] = useState<'approve' | 'dismiss' | 'cancel' | null>(null)
  const [editing, setEditing] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [options, setOptions] = useState<ApproveOptions | null>(null)
  const inBrowser = useInBrowser()

  const refresh = useCallback(async () => {
    try {
      const res = await getAgentAction(action.id)
      if (!isRefusal(res)) setV(res)
    } catch {
      // The next poll or action reads it again.
    }
  }, [action.id])

  // A running action is re-read until it ends (DONE, FAILED, or FAILED by the 15-minute sweep).
  useEffect(() => {
    if (v.status !== 'RUNNING') return
    let busyPoll = false
    const timer = setInterval(() => {
      if (busyPoll) return
      busyPoll = true
      void refresh().finally(() => {
        busyPoll = false
      })
    }, ACTION_POLL_MS)
    return () => clearInterval(timer)
  }, [v.status, refresh])

  const ApproveBody = APPROVE_BODIES[v.actionKind]
  const shown = actionButtons(v, true)
  const enabled = actionButtons(v, canWrite && busy === null)
  const approveReady = !ApproveBody || options?.ready === true

  async function run(kind: 'approve' | 'dismiss' | 'cancel') {
    setBusy(kind)
    try {
      if (kind === 'approve') {
        // The version on screen: if the action changed since, the server refuses instead of running it.
        const res = await approveAgentAction(v.id, v.version, ApproveBody ? options?.approval : undefined)
        if (res.ok) toast.success(res.note || 'Done')
        else toast.error(res.error)
      } else if (kind === 'dismiss') {
        const res = await dismissAgentAction(v.id)
        if (res.ok) toast.success('Dismissed')
        else toast.error(res.error)
      } else {
        const res = await cancelAgentActionSchedule(v.id)
        if (res.ok) toast.success(res.note || 'Schedule cancelled.')
        else toast.error(res.error)
      }
    } catch {
      toast.error(FAILED)
    } finally {
      await refresh()
      setBusy(null)
    }
  }

  const p = v.preview
  const chip = actionChip(v)
  const body = p.body ?? ''
  const long = body.length > ACTION_BODY_PREVIEW_CHARS
  const bodyShown = expanded || !long ? body : `${body.slice(0, ACTION_BODY_PREVIEW_CHARS).trimEnd()}…`
  const resultLink = safeLink(v.resultUrl)
  const block = canWrite || needsApproval ? undefined : TEAM_READ_ONLY

  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`${CHIP} bg-primary/10 text-primary ring-primary/25`}>{ACTION_KIND_LABELS[v.actionKind]}</span>
        <span className="min-w-0 truncate text-xs text-muted-foreground">{v.clientName}</span>
        <span className="ml-auto flex flex-wrap items-center justify-end gap-2">
          <ChatTag tag={tag} />
          <span className={cn(CHIP, TONE_CLASS[chip.tone])}>
            {v.status === 'RUNNING' && <Loader2 className="mr-1 h-3 w-3 animate-spin" aria-hidden />}
            {chip.label}
          </span>
        </span>
      </div>

      <h4 className="mt-2 flex items-start gap-2 text-sm font-semibold tracking-tight text-foreground">
        <Zap className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 break-words">{p.title}</span>
      </h4>
      {p.via && <p className="mt-1 pl-6 text-xs text-muted-foreground">{p.via}</p>}

      {p.review && (
        <div className="mt-3 rounded-xl border border-border px-3 py-2">
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">{p.review.reviewer}</span>
            <Stars count={p.review.stars} />
          </p>
          {p.review.comment && <p className="mt-1 whitespace-pre-wrap break-words text-sm text-foreground">{p.review.comment}</p>}
        </div>
      )}

      {p.fields.length > 0 && (
        <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
          {p.fields.map((f) => (
            <div key={f.label} className="contents">
              <dt className="text-muted-foreground">{f.label}</dt>
              <dd className="break-words text-foreground">{f.value}</dd>
            </div>
          ))}
        </dl>
      )}

      {body && (
        <div className="mt-3 rounded-xl bg-muted/50 p-3">
          <p className={cn('whitespace-pre-wrap break-words text-sm text-foreground', v.actionKind === 'seo_fix' && body.startsWith('{') && 'font-mono text-xs')}>
            {bodyShown}
          </p>
          {long && (
            <button type="button" onClick={() => setExpanded((x) => !x)} className="mt-2 text-xs font-medium text-primary hover:underline">
              {expanded ? 'Show less' : 'Show more'}
            </button>
          )}
        </div>
      )}

      {v.imageFileId && (
        // eslint-disable-next-line @next/next/no-img-element -- a stored run file served by our own route
        <img
          src={`/api/agency-agents/files/${encodeURIComponent(v.imageFileId)}?inline=1`}
          alt={p.imageFile ? `Image: ${p.imageFile}` : 'Image'}
          className="mt-3 max-h-64 w-auto rounded-xl border border-border object-contain"
        />
      )}
      {!v.imageFileId && p.imageFile && <p className="mt-3 text-xs text-muted-foreground">Image: {p.imageFile}</p>}

      {p.scheduledFor && (
        <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
          <CalendarClock className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>
            Scheduled for{' '}
            <time dateTime={p.scheduledFor} className="font-medium text-foreground">
              {inBrowser ? localTime(p.scheduledFor) : utcTime(p.scheduledFor)}
            </time>
          </span>
        </p>
      )}

      {v.status === 'DONE' && (v.resultNote || resultLink) && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {v.resultNote &&
            (v.actionKind === 'gbp_profile_update' ? (
              <ProfileResultList note={v.resultNote} />
            ) : (
              <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-xs text-foreground">{v.resultNote}</p>
            ))}
          {resultLink && (
            <Button asChild size="sm" variant="outline">
              <a href={resultLink} target="_blank" rel="noopener noreferrer">
                <ExternalLink /> Open
              </a>
            </Button>
          )}
        </div>
      )}

      {v.status === 'FAILED' && v.error && (
        <div className="mt-3 space-y-2">
          <p role="alert" className="whitespace-pre-wrap break-words text-xs text-bad">
            {v.error}
          </p>
          {v.errorDetail && (
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-muted px-3 py-2 font-mono text-[11px] text-muted-foreground">
              {v.errorDetail}
            </pre>
          )}
        </div>
      )}

      {ApproveBody && (v.status === 'PENDING' || v.status === 'FAILED') && (
        <div className="mt-3">
          <ApproveBody action={v} disabled={!enabled.approve} onChange={setOptions} />
        </div>
      )}

      {(shown.approve || shown.edit || shown.dismiss || shown.cancel) && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {shown.approve && (
            <Button type="button" size="sm" disabled={!enabled.approve || !approveReady} title={block} onClick={() => void run('approve')}>
              {busy === 'approve' ? <Loader2 className="animate-spin" /> : <Check />} {enabled.approveLabel}
            </Button>
          )}
          {shown.edit && (
            <Button type="button" size="sm" variant="outline" disabled={!enabled.edit} title={block} onClick={() => setEditing(true)}>
              <Pencil /> Edit
            </Button>
          )}
          {shown.dismiss && (
            <Button type="button" size="sm" variant="outline" disabled={!enabled.dismiss} title={block} onClick={() => void run('dismiss')}>
              {busy === 'dismiss' ? <Loader2 className="animate-spin" /> : <X />} Dismiss
            </Button>
          )}
          {shown.cancel && (
            <Button type="button" size="sm" variant="outline" disabled={!enabled.cancel} title={block} onClick={() => void run('cancel')}>
              {busy === 'cancel' ? <Loader2 className="animate-spin" /> : <XCircle />} Cancel scheduled post
            </Button>
          )}
          {!canWrite && <span className="text-xs text-muted-foreground">{needsApproval ? NEEDS_APPROVAL : TEAM_READ_ONLY}</span>}
        </div>
      )}
      {isTeamOnly(v.access) && shown.approve && DRIVE_KINDS.includes(v.actionKind) && <p className="mt-2 text-xs text-muted-foreground">{AGENCY_CAN_OPEN}</p>}

      {editing && <ActionEditDialog action={v} open={editing} onOpenChange={setEditing} onSaved={() => void refresh()} />}
    </div>
  )
}

function Stars({ count }: { count: number }) {
  const n = Math.max(0, Math.min(5, Math.round(count)))
  return (
    <span className="inline-flex items-center gap-0.5" role="img" aria-label={`${n} out of 5 stars`}>
      {Array.from({ length: 5 }, (_, i) => (
        <Star key={i} className={cn('h-3 w-3', i < n ? 'fill-current text-warn' : 'text-muted-foreground/50')} aria-hidden />
      ))}
    </span>
  )
}
