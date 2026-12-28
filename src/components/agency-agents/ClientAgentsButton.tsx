'use client'

// "AI agent" on the client page header: opens the chat sheet for this client. The page opens it
// at load for ?agents=1 (the Clients table's "Chat with AI" from the team's all-agencies list);
// closing it drops that flag from the address so a reload doesn't reopen it.
import { useState } from 'react'
import { Bot } from 'lucide-react'
import { AgentChatSheet } from './AgentChatSheet'
import type { AgentViewer } from './chat-state'

export function ClientAgentsButton({
  clientAccountId,
  businessName,
  viewer,
  canWrite,
  initialOpen = false,
}: {
  clientAccountId: string
  businessName: string
  viewer: AgentViewer
  canWrite: boolean
  initialOpen?: boolean
}) {
  const [open, setOpen] = useState(initialOpen)

  function onOpenChange(next: boolean) {
    setOpen(next)
    if (!next) {
      const url = new URL(window.location.href)
      if (url.searchParams.has('agents')) {
        url.searchParams.delete('agents')
        window.history.replaceState(window.history.state, '', url)
      }
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-border/60 bg-card px-3 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
      >
        <Bot className="h-4 w-4 text-primary" aria-hidden />
        AI agent
      </button>
      <AgentChatSheet
        open={open}
        onOpenChange={onOpenChange}
        clientAccountId={clientAccountId}
        businessName={businessName}
        available
        viewer={viewer}
        canWrite={canWrite}
      />
    </>
  )
}
