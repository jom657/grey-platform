'use client'

// The AI agent sheet: the agent's chats for one client (clientAccountId) or the whole agency (null).
// Only the chat's message list scrolls, inside the sheet.
import { Sparkles } from 'lucide-react'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { AgentChatPanel } from './AgentChatPanel'
import type { AgentViewer } from './chat-state'

export function AgentChatSheet({
  open,
  onOpenChange,
  clientAccountId,
  businessName,
  available,
  viewer,
  canWrite,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  clientAccountId: string | null
  businessName: string
  /** agentAvailable, computed on the server. */
  available: boolean
  viewer: AgentViewer
  canWrite: boolean
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="!w-full !max-w-[min(1100px,95vw)] p-0 flex flex-col gap-0 sm:!max-w-[min(1100px,95vw)]">
        <SheetHeader className="border-b border-border px-5 py-4 pr-12">
          <SheetTitle className="flex items-center gap-2 text-base font-semibold tracking-tight">
            <Sparkles className="h-4 w-4 shrink-0 text-primary" aria-hidden />
            <span className="truncate">AI agent — {businessName}</span>
          </SheetTitle>
          <SheetDescription className="sr-only">Chat with the AI agent and review the work it saves.</SheetDescription>
        </SheetHeader>
        {available ? (
          // Keyed so a new client starts the panel fresh (its chats, stream and draft). The sheet
          // unmounts its content when closed, so a closed sheet fetches and streams nothing.
          <AgentChatPanel key={clientAccountId ?? 'agency'} clientAccountId={clientAccountId} viewer={viewer} canWrite={canWrite} />
        ) : (
          <div className="flex flex-1 items-center justify-center p-8 text-sm text-muted-foreground">AI agents are off for this agency.</div>
        )}
      </SheetContent>
    </Sheet>
  )
}
