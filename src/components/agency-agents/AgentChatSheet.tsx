'use client'

// The AI agents sheet: the agents the agency can run on the left, the chosen agent's chat on the
// right. For one client (clientAccountId) or the whole agency (null). Only the chat's message list
// scrolls, inside the sheet.
import { useState } from 'react'
import { Sparkles } from 'lucide-react'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import type { RunnableAgentKey } from '@/lib/agency-agents/features'
import { AgentChatPanel } from './AgentChatPanel'
import { AgentTabs } from './AgentTabs'

export function AgentChatSheet({
  open,
  onOpenChange,
  clientAccountId,
  businessName,
  agents,
  canWrite,
  initialAgent,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  clientAccountId: string | null
  businessName: string
  agents: RunnableAgentKey[]
  canWrite: boolean
  initialAgent?: RunnableAgentKey
}) {
  const [picked, setPicked] = useState<RunnableAgentKey | null>(initialAgent ?? null)
  // The picked agent, if the agency can still run it; else the first one it can.
  const active = picked && agents.includes(picked) ? picked : (agents[0] ?? null)

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="!w-full !max-w-[min(1100px,95vw)] p-0 flex flex-col gap-0 sm:!max-w-[min(1100px,95vw)]">
        <SheetHeader className="border-b border-border px-5 py-4 pr-12">
          <SheetTitle className="flex items-center gap-2 text-base font-semibold tracking-tight">
            <Sparkles className="h-4 w-4 shrink-0 text-primary" aria-hidden />
            <span className="truncate">AI agents — {businessName}</span>
          </SheetTitle>
          <SheetDescription className="sr-only">Chat with your AI agents and review the work they save.</SheetDescription>
        </SheetHeader>
        {active === null ? (
          <div className="flex flex-1 items-center justify-center p-8 text-sm text-muted-foreground">AI agents are off for this agency.</div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
            <div className="shrink-0 border-b border-border p-3 sm:w-44 sm:border-b-0 sm:border-r">
              <AgentTabs agents={agents} active={active} onChange={setPicked} />
            </div>
            {/* Keyed so a new client or agent starts the panel fresh (its chats, stream and draft). The
                sheet unmounts its content when closed, so a closed sheet fetches and streams nothing. */}
            <AgentChatPanel key={`${clientAccountId ?? 'agency'}:${active}`} clientAccountId={clientAccountId} agentKey={active} canWrite={canWrite} />
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}
