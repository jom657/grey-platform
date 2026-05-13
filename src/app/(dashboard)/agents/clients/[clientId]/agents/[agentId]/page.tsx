import { notFound } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft, Settings2, MessageSquare, Clock, Plus, Sparkles } from 'lucide-react'
import { getAgent } from '@/actions/agents/agents'
import { getConversations, getConversation } from '@/actions/agents/conversations'
import { AgentChat } from '@/components/agents/AgentChat'
import type { AgentMessage } from '@/types/agents'

export default async function AgentDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ clientId: string; agentId: string }>
  searchParams: Promise<{ conversationId?: string }>
}) {
  const { clientId, agentId } = await params
  const { conversationId: qConvId } = await searchParams

  const agent = await getAgent(agentId)
  if (!agent) notFound()

  // Load conversation messages if one is selected
  let conversationId: string | null = null
  let initialMessages: AgentMessage[] = []

  if (qConvId) {
    const conv = await getConversation(qConvId)
    if (conv && conv.agentId === agentId) {
      conversationId = conv.id
      initialMessages = conv.messages as AgentMessage[]
    }
  }

  // Sidebar: existing non-empty conversations for this agent
  const conversations = await getConversations(clientId, agentId)

  return (
    <div className="flex h-full overflow-hidden bg-background">
      {/* Sidebar */}
      <aside className="w-64 flex flex-col shrink-0 bg-card/40 border-r border-border/60">
        {/* Back + Agent info */}
        <div className="p-4 space-y-3 border-b border-border/60">
          <Link
            href={`/agents/clients/${clientId}`}
            className="inline-flex items-center gap-2 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to client
          </Link>

          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl text-base shrink-0 bg-primary/12 ring-1 ring-inset ring-primary/20">
              {agent.avatarEmoji ?? '🤖'}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-foreground truncate">{agent.name}</p>
              <p className="text-[11px] text-muted-foreground truncate">{agent.role}</p>
            </div>
          </div>

          {/* New chat button */}
          <Link
            href={`/agents/clients/${clientId}/agents/${agentId}`}
            className="flex items-center justify-center gap-1.5 w-full py-2 rounded-lg text-xs font-semibold transition-all bg-primary/12 text-primary ring-1 ring-inset ring-primary/25 hover:bg-primary/20"
          >
            <Plus className="h-3.5 w-3.5" />
            New conversation
          </Link>
        </div>

        {/* Conversations list */}
        <div className="flex-1 overflow-y-auto scroll-modern py-2">
          {conversations.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 px-4 py-8 text-center">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-muted/50 ring-1 ring-inset ring-border/60">
                <MessageSquare className="h-4 w-4 text-muted-foreground" />
              </div>
              <p className="text-xs text-muted-foreground">No conversations yet</p>
            </div>
          ) : (
            <div className="space-y-2 px-2">
              <p className="px-2 pt-1 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                Recent
              </p>
              {conversations.map((conv) => {
                const isActive = conv.id === conversationId
                return (
                  <Link
                    key={conv.id}
                    href={`/agents/clients/${clientId}/agents/${agentId}?conversationId=${conv.id}`}
                    className={`flex flex-col gap-0.5 px-3 py-2.5 rounded-xl border transition-all group ${
                      isActive
                        ? 'border-primary/50 ring-2 ring-inset ring-primary/30 bg-primary/15 dark:bg-primary/20 shadow-[0_0_0_1px_oklch(from_var(--primary)_l_c_h_/_0.30),0_8px_24px_-12px_oklch(from_var(--primary)_l_c_h_/_0.50)]'
                        : 'analytics-subcard border-border/60 hover:border-border'
                    }`}
                  >
                    <div className="flex items-start gap-1.5 min-w-0">
                      {conv.isBuiltIn ? (
                        <Sparkles className="h-3 w-3 mt-0.5 shrink-0 text-primary" />
                      ) : (
                        <MessageSquare className={`h-3 w-3 mt-0.5 shrink-0 ${isActive ? 'text-primary' : 'text-muted-foreground group-hover:text-foreground/70'}`} />
                      )}
                      <span
                        className={`text-xs truncate leading-tight ${
                          isActive ? 'text-foreground font-semibold' : 'text-muted-foreground group-hover:text-foreground'
                        }`}
                      >
                        {conv.title ?? `Chat ${new Date(conv.createdAt).toLocaleDateString()}`}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 pl-[18px]">
                      <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
                        <Clock className="h-2.5 w-2.5" />
                        {new Date(conv.updatedAt).toLocaleDateString()}
                      </span>
                      <span className="text-[10px] text-muted-foreground">
                        {conv.messageCount} msg{conv.messageCount !== 1 ? 's' : ''}
                      </span>
                    </div>
                  </Link>
                )
              })}
            </div>
          )}
        </div>

        {/* Settings link */}
        <div className="p-3 border-t border-border/60">
          <Link
            href={`/agents/clients/${clientId}/agents/${agentId}/settings`}
            className="flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-all"
          >
            <Settings2 className="h-3.5 w-3.5" />
            Agent settings
          </Link>
        </div>
      </aside>

      {/* Chat — `key` forces a re-mount when conversation changes so the
          internal `useState(initialMessages)` re-initializes with the new
          conversation's messages instead of being stuck on the first one. */}
      <div className="flex-1 min-w-0">
        <AgentChat
          key={conversationId ?? "new"}
          conversationId={conversationId}
          agent={agent}
          clientId={clientId}
          initialMessages={initialMessages}
        />
      </div>
    </div>
  )
}
