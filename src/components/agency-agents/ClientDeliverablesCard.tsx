// "Saved work" at the end of the client page's This month tab: what the AI agent saved for this
// client (listClientDeliverables, newest first), each as a DeliverableCard. `deliverables` null =
// the list couldn't be read; the card says so instead of failing the page.
import { Bot } from 'lucide-react'
import type { DeliverableView } from '@/lib/agency-agents/chat-read'
import { chatTag, type AgentViewer } from './chat-state'
import { DeliverableCard } from './DeliverableCard'

export function ClientDeliverablesCard({
  deliverables,
  canWrite,
  viewer,
}: {
  deliverables: DeliverableView[] | null
  canWrite: boolean
  viewer: AgentViewer
}) {
  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <div className="flex items-center gap-2.5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20">
          <Bot className="h-4 w-4" aria-hidden />
        </div>
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold tracking-tight text-foreground">Saved work</h2>
          <p className="text-xs text-muted-foreground">What the AI agent saved for this client.</p>
        </div>
      </div>
      {deliverables === null ? (
        <p className="mt-4 rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
          Saved work isn&apos;t available right now.
        </p>
      ) : deliverables.length === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
          Nothing saved yet. Work the agent saves for this client shows here.
        </p>
      ) : (
        <div className="mt-4 space-y-3">
          {deliverables.map((d) => (
            <DeliverableCard key={d.id} d={d} canWrite={canWrite} tag={chatTag(viewer, d.access)} />
          ))}
        </div>
      )}
    </section>
  )
}
