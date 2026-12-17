'use client'

// One piece of work an agent saved (a blog post, ad copy, an audit…): a preview of it, its files,
// and what staff can do with it. Copy works for everyone; Save to Drive and Send to WordPress are
// writes (the actions check requirePortalWrite and the agent switch again server-side).
import { useState, type ReactNode } from 'react'
import { Copy, ExternalLink, FileText, Loader2, Paperclip, Send, UploadCloud } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { saveAgentDeliverableToDrive, sendAgentDeliverableToWordPress } from '@/actions/agency-agent-work'
import type { DeliverableView } from '@/lib/agency-agents/chat-read'
import { TEAM_READ_ONLY } from '@/lib/portal/read-only'
import { cn } from '@/lib/utils'
import { AGENCY_CAN_OPEN, NEEDS_APPROVAL, fileSizeLabel, isTeamOnly, kindLabel, type CardRights } from './chat-state'
import { Markdown } from './Markdown'

const PREVIEW_CHARS = 600
const WORDPRESS_KINDS = ['BLOG_POST', 'PAGE']
const NO_WORDPRESS = "Add this client's WordPress login in Blog settings first."
const FAILED = 'Something went wrong. Please try again.'

export const CHIP = 'inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ring-1 ring-inset'

/** Whose chat or work it is (`chatTag`), in our team's chat list and on the client page. Nothing for an agency user. */
export function ChatTag({ tag, className }: { tag: string | null; className?: string }) {
  return tag && <span className={cn(CHIP, 'shrink-0 bg-muted text-muted-foreground ring-border', className)}>{tag}</span>
}

/** `tag` says whose work it is; a chat leaves it out, as the line above its composer says it. */
export function DeliverableCard({ d, canWrite, needsApproval = false, tag = null }: { d: DeliverableView; tag?: string | null } & CardRights) {
  const [expanded, setExpanded] = useState(false)
  const [driveUrl, setDriveUrl] = useState(d.driveUrl)
  const [busy, setBusy] = useState<'drive' | 'wordpress' | null>(null)

  const long = d.body.length > PREVIEW_CHARS
  const shown = expanded || !long ? d.body : `${d.body.slice(0, PREVIEW_CHARS).trimEnd()}…`
  const wordpressKind = WORDPRESS_KINDS.includes(d.kind)

  async function copy() {
    try {
      await navigator.clipboard.writeText(d.body)
      toast.success('Copied')
    } catch {
      toast.error("Couldn't copy. Select the text and copy it instead.")
    }
  }

  async function saveToDrive() {
    setBusy('drive')
    try {
      const res = await saveAgentDeliverableToDrive(d.id)
      if (res.ok) {
        setDriveUrl(res.url)
        toast.success('Saved to Drive', { action: { label: 'Open', onClick: () => window.open(res.url, '_blank', 'noopener') } })
      } else toast.error(res.error)
    } catch {
      toast.error(FAILED)
    } finally {
      setBusy(null)
    }
  }

  async function sendToWordPress() {
    setBusy('wordpress')
    try {
      const res = await sendAgentDeliverableToWordPress(d.id)
      if (res.ok) {
        toast.success('Sent to WordPress as a draft', {
          action: { label: 'Open', onClick: () => window.open(res.url, '_blank', 'noopener') },
        })
      } else toast.error(res.error)
    } catch {
      toast.error(FAILED)
    } finally {
      setBusy(null)
    }
  }

  // Why a button is off: one line on the card when an approval is missing, else a tooltip on the button.
  const readOnly = canWrite || needsApproval ? null : TEAM_READ_ONLY
  const off = !canWrite || busy !== null

  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`${CHIP} bg-primary/10 text-primary ring-primary/25`}>{kindLabel(d.kind)}</span>
        <span className="text-xs text-muted-foreground">{d.clientName}</span>
        <ChatTag tag={tag} className="ml-auto" />
      </div>
      <h4 className="mt-2 flex items-start gap-2 text-sm font-semibold tracking-tight text-foreground">
        <FileText className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 break-words">{d.title}</span>
      </h4>

      {d.body && (
        <div className="mt-2 rounded-xl bg-muted/50 p-3 text-foreground">
          <Markdown>{shown}</Markdown>
          {long && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="mt-2 text-xs font-medium text-primary hover:underline"
            >
              {expanded ? 'Show less' : 'Show more'}
            </button>
          )}
        </div>
      )}

      {d.files.length > 0 && <FileLinks files={d.files} />}

      <div className="mt-3 flex flex-wrap items-start gap-2">
        <Button type="button" size="sm" variant="outline" onClick={copy}>
          <Copy /> Copy
        </Button>
        {driveUrl ? (
          <Button asChild size="sm" variant="outline">
            <a href={driveUrl} target="_blank" rel="noopener noreferrer">
              <ExternalLink /> Open in Drive
            </a>
          </Button>
        ) : (
          <SaveToDriveButton block={readOnly} busy={busy === 'drive'} disabled={off} teamOnly={isTeamOnly(d.access)} onClick={saveToDrive} />
        )}
        {wordpressKind && (
          <WriteButton
            block={readOnly ?? (canWrite && !d.canWordPress ? NO_WORDPRESS : null)}
            busy={busy === 'wordpress'}
            disabled={off}
            onClick={sendToWordPress}
          >
            <Send /> Send to WordPress
          </WriteButton>
        )}
      </div>
      {needsApproval && (!driveUrl || wordpressKind) && <p className="mt-2 text-xs text-muted-foreground">{NEEDS_APPROVAL}</p>}
    </div>
  )
}

/** An outline button that is disabled with a tooltip saying why when `block` is set. */
export function WriteButton({
  block,
  busy,
  disabled,
  onClick,
  children,
}: {
  block: string | null
  busy: boolean
  disabled: boolean
  onClick: () => void
  children: ReactNode
}) {
  const button = (
    <Button type="button" size="sm" variant="outline" disabled={!!block || disabled} onClick={onClick}>
      {busy ? <Loader2 className="animate-spin" /> : null}
      {children}
    </Button>
  )
  if (!block) return button
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {/* A disabled button gets no pointer events, so the wrapper carries the tooltip. */}
        <span tabIndex={0} className="inline-flex">
          {button}
        </span>
      </TooltipTrigger>
      <TooltipContent>{block}</TooltipContent>
    </Tooltip>
  )
}

/** Save to Drive; for our team's private work it says under the button who can open the file then. */
export function SaveToDriveButton({
  teamOnly,
  ...button
}: {
  block: string | null
  busy: boolean
  disabled: boolean
  teamOnly: boolean
  onClick: () => void
}) {
  return (
    <div className="flex flex-col items-start gap-1">
      <WriteButton {...button}>
        <UploadCloud /> Save to Drive
      </WriteButton>
      {teamOnly && <span className="text-xs text-muted-foreground">{AGENCY_CAN_OPEN}</span>}
    </div>
  )
}

/** Download links for the files a run saved (served by /api/agency-agents/files/<id>). */
export function FileLinks({ files }: { files: { id: string; name: string; size: number }[] }) {
  return (
    <ul className="mt-3 space-y-1">
      {files.map((f) => (
        <li key={f.id}>
          <a
            href={`/api/agency-agents/files/${encodeURIComponent(f.id)}`}
            download
            className="inline-flex max-w-full items-center gap-1.5 text-xs font-medium text-primary hover:underline"
          >
            <Paperclip className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="truncate">{f.name}</span>
            <span className="shrink-0 font-normal text-muted-foreground tabular-nums">{fileSizeLabel(f.size)}</span>
          </a>
        </li>
      ))}
    </ul>
  )
}
