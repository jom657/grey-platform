'use client'

import { useCallback, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Sheet, SheetContent, SheetTrigger, SheetTitle } from '@/components/ui/sheet'
import { ProjectChatPanel } from './ProjectChatPanel'
import { pmLoadAgentChat } from '@/actions/agents/project-invocation'
import { toast } from 'sonner'

type LoadedData = Awaited<ReturnType<typeof pmLoadAgentChat>>

interface Props {
  projectId: string
  agentId: string
  // Optional explicit conversation to land on (e.g., from RecentConversations).
  // If omitted, the sheet picks the latest or creates fresh.
  conversationId?: string
  children: React.ReactNode
}

export function ProjectChatSheet({ projectId, agentId, conversationId, children }: Props) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [data, setData] = useState<LoadedData | null>(null)

  const handleOpenChange = useCallback(
    async (next: boolean) => {
      setOpen(next)
      if (!next) return
      // Fetch on every open so the conversation list / messages are fresh.
      // Cheap because most chats are short.
      setLoading(true)
      try {
        const result = await pmLoadAgentChat({ projectId, agentId, conversationId })
        setData(result)
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to load chat')
        setOpen(false)
      } finally {
        setLoading(false)
      }
    },
    [projectId, agentId, conversationId],
  )

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetTrigger asChild>{children}</SheetTrigger>
      <SheetContent
        side="right"
        className="!w-full !max-w-[min(960px,90vw)] p-0 flex flex-col gap-0 sm:!max-w-[min(960px,90vw)]"
      >
        <SheetTitle className="sr-only">Project chat</SheetTitle>
        {loading || !data ? (
          <div className="flex h-full items-center justify-center">
            <Loader2 className="h-5 w-5 animate-spin text-primary" />
          </div>
        ) : (
          <ProjectChatPanel
            projectId={projectId}
            agent={data.agent}
            initialConversationId={data.conversationId}
            initialMessages={data.messages}
            initialConversations={data.conversations}
          />
        )}
      </SheetContent>
    </Sheet>
  )
}
