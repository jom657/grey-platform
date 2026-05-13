'use client'

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import { Sparkles, ArrowRight, Loader2 } from 'lucide-react'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { ProjectChatPanel } from './ProjectChatPanel'
import {
  pmGetFloatingAiState,
  pmLoadAgentChat,
} from '@/actions/agents/project-invocation'
import { toast } from 'sonner'

type FloatingState = Awaited<ReturnType<typeof pmGetFloatingAiState>>
type ChatData = Awaited<ReturnType<typeof pmLoadAgentChat>>

interface Props {
  projectId: string
}

export function FloatingProjectAi({ projectId }: Props) {
  const [state, setState] = useState<FloatingState | null>(null)
  const [open, setOpen] = useState(false)
  const [chatData, setChatData] = useState<ChatData | null>(null)
  const [chatLoading, setChatLoading] = useState(false)
  const [mounted, setMounted] = useState(false)

  // Mark client-mounted so the portal target (document.body) is available.
  useEffect(() => {
    setMounted(true)
  }, [])

  // Resolve once on mount. Cheap query — single project lookup. We hide the
  // button entirely if the user can't see this project.
  useEffect(() => {
    let cancelled = false
    pmGetFloatingAiState(projectId).then((s) => {
      if (!cancelled) setState(s)
    }).catch(() => {
      if (!cancelled) setState({ status: 'forbidden' as const })
    })
    return () => { cancelled = true }
  }, [projectId])

  const handleOpenChange = async (next: boolean) => {
    setOpen(next)
    if (!next || state?.status !== 'ready') return
    if (chatData) return // already loaded this session
    setChatLoading(true)
    try {
      const data = await pmLoadAgentChat({ projectId, agentId: state.agentId })
      setChatData(data)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load chat')
      setOpen(false)
    } finally {
      setChatLoading(false)
    }
  }

  if (!state || state.status === 'forbidden') return null

  // Portal the FAB straight to document.body so it bypasses any containing
  // block created by ancestor elements (transform/filter/backdrop-filter on
  // <main> or wrapper divs). `position: fixed` then anchors to the true
  // viewport, putting the button at the bottom-right corner reliably.
  const fab = (
    <button
      type="button"
      onClick={() => handleOpenChange(true)}
      aria-label="Open project AI assistant"
      title="Ask the AI assistant"
      className="fixed bottom-24 right-6 z-50 flex h-13 w-13 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg transition-all duration-200 hover:bg-primary/90 hover:shadow-xl hover:scale-105 active:scale-95"
    >
      <Sparkles className="h-5 w-5" />
    </button>
  )

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      {mounted && createPortal(fab, document.body)}

      <SheetContent
        side="right"
        className="!w-full !max-w-[min(960px,90vw)] p-0 flex flex-col gap-0 sm:!max-w-[min(960px,90vw)]"
      >
        <SheetTitle className="sr-only">Project AI assistant</SheetTitle>

        {state.status === 'unlinked' ? (
          <UnlinkedCta projectId={projectId} isAdmin={state.isAdmin} />
        ) : chatLoading || !chatData ? (
          <div className="flex h-full items-center justify-center">
            <Loader2 className="h-5 w-5 animate-spin text-primary" />
          </div>
        ) : (
          <ProjectChatPanel
            projectId={projectId}
            agent={chatData.agent}
            initialConversationId={chatData.conversationId}
            initialMessages={chatData.messages}
            initialConversations={chatData.conversations}
          />
        )}
      </SheetContent>
    </Sheet>
  )
}

function UnlinkedCta({ projectId, isAdmin }: { projectId: string; isAdmin: boolean }) {
  return (
    <div className="flex h-full flex-col items-center justify-center text-center px-8 gap-4">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/25">
        <Sparkles className="h-6 w-6" />
      </div>
      <div className="space-y-1.5 max-w-md">
        <h2 className="text-lg font-semibold tracking-tight">
          AI Assistant not set up yet
        </h2>
        <p className="text-sm text-muted-foreground leading-relaxed">
          This project hasn&apos;t been linked to an AI client workspace.
          Once linked, the assistant will know this client&apos;s brand,
          voice, and project context — and members can ask it anything from
          any tab.
        </p>
      </div>
      {isAdmin ? (
        <Link
          href={`/projects/${projectId}`}
          className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
        >
          Open project · link an AI client in the AI tab
          <ArrowRight className="h-4 w-4" />
        </Link>
      ) : (
        <p className="text-xs text-muted-foreground">
          Ask an admin to link this project to a client in the AI tab.
        </p>
      )}
    </div>
  )
}
