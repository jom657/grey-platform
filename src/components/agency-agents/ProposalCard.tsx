'use client'

// A change an agent suggested (a Brain update or a new task): staff accept or dismiss it. Once
// decided it shows a status chip instead. Both are writes (checked again server-side).
import { useState } from 'react'
import { Check, Lightbulb, Loader2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { acceptAgentProposal, dismissAgentProposal } from '@/actions/agency-agent-work'
import type { ProposalView } from '@/lib/agency-agents/chat-read'
import { TEAM_READ_ONLY } from '@/lib/portal/read-only'
import { NEEDS_APPROVAL, type CardRights } from './chat-state'
import { CHIP } from './DeliverableCard'

const PREVIEW_CHARS = 400
const FAILED = 'Something went wrong. Please try again.'

const STATUS_CHIP: Record<string, { label: string; className: string }> = {
  ACCEPTED: { label: 'Accepted', className: 'bg-[var(--good-soft)] text-good ring-current/25' },
  DISMISSED: { label: 'Dismissed', className: 'bg-muted text-muted-foreground ring-border' },
}

export function ProposalCard({ p, canWrite, needsApproval = false }: { p: ProposalView } & CardRights) {
  const [status, setStatus] = useState(p.status)
  const [busy, setBusy] = useState<'accept' | 'dismiss' | null>(null)
  const [expanded, setExpanded] = useState(false)

  const long = p.detail.length > PREVIEW_CHARS
  const detail = expanded || !long ? p.detail : `${p.detail.slice(0, PREVIEW_CHARS).trimEnd()}…`

  async function decide(kind: 'accept' | 'dismiss') {
    setBusy(kind)
    try {
      const res = kind === 'accept' ? await acceptAgentProposal(p.id) : await dismissAgentProposal(p.id)
      if (res.ok) {
        setStatus(kind === 'accept' ? 'ACCEPTED' : 'DISMISSED')
        toast.success(kind === 'accept' ? (p.kind === 'TASK' ? 'Task added' : 'Brain updated') : 'Dismissed')
      } else toast.error(res.error)
    } catch {
      toast.error(FAILED)
    } finally {
      setBusy(null)
    }
  }

  const chip = STATUS_CHIP[status]
  const title = canWrite || needsApproval ? undefined : TEAM_READ_ONLY

  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`${CHIP} bg-[var(--warn-soft)] text-warn ring-current/25`}>
          {p.kind === 'TASK' ? 'Suggested task' : 'Brain suggestion'}
        </span>
        <span className="text-xs text-muted-foreground">{p.clientName}</span>
      </div>
      <p className="mt-2 flex items-start gap-2 text-sm font-semibold tracking-tight text-foreground">
        <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 break-words">{p.summary}</span>
      </p>
      {detail && (
        <div className="mt-2 rounded-xl bg-muted/50 p-3">
          <p className="whitespace-pre-wrap break-words text-sm text-foreground">{detail}</p>
          {long && (
            <button type="button" onClick={() => setExpanded((v) => !v)} className="mt-2 text-xs font-medium text-primary hover:underline">
              {expanded ? 'Show less' : 'Show more'}
            </button>
          )}
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {status === 'PENDING' ? (
          <>
            <Button type="button" size="sm" disabled={!canWrite || busy !== null} title={title} onClick={() => decide('accept')}>
              {busy === 'accept' ? <Loader2 className="animate-spin" /> : <Check />} Accept
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!canWrite || busy !== null}
              title={title}
              onClick={() => decide('dismiss')}
            >
              {busy === 'dismiss' ? <Loader2 className="animate-spin" /> : <X />} Dismiss
            </Button>
            {!canWrite && <span className="text-xs text-muted-foreground">{needsApproval ? NEEDS_APPROVAL : TEAM_READ_ONLY}</span>}
          </>
        ) : (
          <span className={`${CHIP} ${chip?.className ?? 'bg-muted text-muted-foreground ring-border'}`}>{chip?.label ?? status}</span>
        )}
      </div>
    </div>
  )
}
