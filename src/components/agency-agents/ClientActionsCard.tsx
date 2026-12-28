// "Agent actions" on the client page's This month tab, above the saved work: what the AI agent
// proposed to do for this client (listClientActions: waiting, running and failed first, then the
// latest decided; for an agency also our team's finished work, read-only), each as an ActionCard.
// `actions` null = the list couldn't be read; the card says so instead of failing the page.
// `accountTeamOnly`: the agency has its AI agents off, so `actions` holds only our team's finished work
// (the page filters it) and the card says nothing about an agent or approvals.
import { Zap } from 'lucide-react'
import type { ActionView } from '@/lib/agency-agents/chat-read'
import { ActionCard } from './ActionCard'
import { chatTag, type AgentViewer } from './chat-state'

export function ClientActionsCard({
  actions,
  canWrite,
  viewer,
  accountTeamOnly = false,
}: {
  actions: ActionView[] | null
  canWrite: boolean
  viewer: AgentViewer
  accountTeamOnly?: boolean
}) {
  const waiting = accountTeamOnly ? 0 : (actions?.filter((a) => a.status === 'PENDING').length ?? 0)
  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <div className="flex items-center gap-2.5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20">
          <Zap className="h-4 w-4" aria-hidden />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold tracking-tight text-foreground">
            {accountTeamOnly ? 'Changes by your account team' : 'Agent actions'}
          </h2>
          <p className="text-xs text-muted-foreground">
            {accountTeamOnly
              ? 'Changes your account team made for this client.'
              : 'What the AI agent wants to do for this client. Nothing runs until it is approved.'}
          </p>
        </div>
        {waiting > 0 && (
          <span className="inline-flex shrink-0 items-center rounded-full bg-[var(--warn-soft)] px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-warn ring-1 ring-inset ring-current/25">
            {waiting} waiting
          </span>
        )}
      </div>
      {actions === null ? (
        <p className="mt-4 rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
          Agent actions aren&apos;t available right now.
        </p>
      ) : actions.length === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
          No actions yet. When the agent proposes a post, a reply or a fix for this client, it waits here for approval.
        </p>
      ) : (
        <div className="mt-4 space-y-3">
          {actions.map((a) => (
            // Remounts when the server's copy changes (after a revalidate), so the card shows it.
            <ActionCard key={`${a.id}:${a.version}:${a.status}`} action={a} canWrite={canWrite} tag={chatTag(viewer, a.access)} />
          ))}
        </div>
      )}
    </section>
  )
}
