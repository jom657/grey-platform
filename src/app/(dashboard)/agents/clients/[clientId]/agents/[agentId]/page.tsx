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
    <div className="flex h-full overflow-hidden" style={{ background: '#09090b' }}>
      {/* Sidebar */}
      <aside
        className="w-60 flex flex-col shrink-0"
        style={{ background: 'rgba(255,255,255,0.02)', borderRight: '1px solid rgba(255,255,255,0.06)' }}
      >
        {/* Back + Agent info */}
        <div className="p-4 space-y-3" style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
          <Link
            href={`/agents/clients/${clientId}`}
            className="flex items-center gap-2 text-xs text-white/35 hover:text-white/70 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to client
          </Link>

          <div className="flex items-center gap-2.5">
            <div
              className="w-9 h-9 rounded-xl flex items-center justify-center text-base shrink-0"
              style={{ background: 'linear-gradient(135deg, rgba(124,58,237,0.25), rgba(79,70,229,0.15))', border: '1px solid rgba(124,58,237,0.2)' }}
            >
              {agent.avatarEmoji ?? '🤖'}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-white/90 truncate">{agent.name}</p>
              <p className="text-[11px] text-white/35 truncate">{agent.role}</p>
            </div>
          </div>

          {/* New chat button */}
          <Link
            href={`/agents/clients/${clientId}/agents/${agentId}`}
            className="flex items-center justify-center gap-1.5 w-full py-1.5 rounded-lg text-xs font-medium transition-all text-violet-300 hover:text-white"
            style={{ background: 'rgba(124,58,237,0.1)', border: '1px solid rgba(124,58,237,0.2)' }}
          >
            <Plus className="w-3.5 h-3.5" />
            New conversation
          </Link>
        </div>

        {/* Conversations list */}
        <div className="flex-1 overflow-y-auto py-2" style={{ scrollbarWidth: 'thin', scrollbarColor: 'rgba(255,255,255,0.08) transparent' }}>
          {conversations.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 px-4 py-8 text-center">
              <MessageSquare className="w-6 h-6 text-white/15" />
              <p className="text-xs text-white/25">No conversations yet</p>
            </div>
          ) : (
            <div className="space-y-0.5 px-2">
              <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-white/20">
                Recent
              </p>
              {conversations.map((conv) => {
                const isActive = conv.id === conversationId
                return (
                  <Link
                    key={conv.id}
                    href={`/agents/clients/${clientId}/agents/${agentId}?conversationId=${conv.id}`}
                    className="flex flex-col gap-0.5 px-2.5 py-2 rounded-lg transition-all group"
                    style={
                      isActive
                        ? { background: 'rgba(124,58,237,0.15)', border: '1px solid rgba(124,58,237,0.2)' }
                        : { border: '1px solid transparent' }
                    }
                  >
                    <div className="flex items-start gap-1.5 min-w-0">
                      {conv.isBuiltIn ? (
                        <Sparkles className="w-3 h-3 mt-0.5 shrink-0 text-violet-400/70" />
                      ) : (
                        <MessageSquare className="w-3 h-3 mt-0.5 shrink-0 text-white/20 group-hover:text-white/40" />
                      )}
                      <span
                        className={`text-xs truncate leading-tight ${isActive ? 'text-white/90 font-medium' : 'text-white/50 group-hover:text-white/75'}`}
                      >
                        {conv.title ?? `Chat ${new Date(conv.createdAt).toLocaleDateString()}`}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 pl-4.5">
                      <span className="flex items-center gap-1 text-[10px] text-white/20">
                        <Clock className="w-2.5 h-2.5" />
                        {new Date(conv.updatedAt).toLocaleDateString()}
                      </span>
                      <span className="text-[10px] text-white/15">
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
        <div className="p-3" style={{ borderTop: '1px solid rgba(255,255,255,0.06)' }}>
          <Link
            href={`/agents/clients/${clientId}/agents/${agentId}/settings`}
            className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-white/30 hover:text-white/70 hover:bg-white/04 transition-all"
          >
            <Settings2 className="w-3.5 h-3.5" />
            Agent settings
          </Link>
        </div>
      </aside>

      {/* Chat */}
      <div className="flex-1 min-w-0">
        <AgentChat
          conversationId={conversationId}
          agent={agent}
          clientId={clientId}
          initialMessages={initialMessages}
        />
      </div>
    </div>
  )
}
