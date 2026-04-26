import { notFound } from 'next/navigation'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { ArrowLeft, Settings2 } from 'lucide-react'
import { getAgent } from '@/actions/agents/agents'
import { getConversations, createConversation } from '@/actions/agents/conversations'
import { AgentChat } from '@/components/agents/AgentChat'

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

  // Resolve which conversation to show
  let conversationId = qConvId
  let initialMessages: import('@/types/agents').AgentMessage[] = []

  if (conversationId) {
    // Load existing conversation messages
    const { getConversation } = await import('@/actions/agents/conversations')
    const conv = await getConversation(conversationId)
    if (!conv || conv.agentId !== agentId) {
      conversationId = undefined
    } else {
      initialMessages = conv.messages as import('@/types/agents').AgentMessage[]
    }
  }

  if (!conversationId) {
    // Create a fresh conversation
    const { conversation } = await createConversation(clientId, agentId)
    conversationId = conversation.id
  }

  // Sidebar: recent conversations for this agent
  const conversations = await getConversations(clientId, agentId)

  return (
    <div className="flex h-[calc(100vh-64px)]">
      {/* Sidebar */}
      <aside className="w-56 border-r flex flex-col bg-muted/20 shrink-0">
        <div className="p-3 border-b">
          <Button asChild variant="ghost" size="sm" className="w-full justify-start gap-2">
            <Link href={`/agents/clients/${clientId}`}>
              <ArrowLeft className="w-4 h-4" />
              Back to client
            </Link>
          </Button>
        </div>

        <div className="p-3 border-b">
          <Button asChild variant="outline" size="sm" className="w-full">
            <Link href={`/agents/clients/${clientId}/agents/${agentId}?new=1`}>
              + New chat
            </Link>
          </Button>
        </div>

        <div className="flex-1 overflow-y-auto">
          {conversations.map((conv) => (
            <Link
              key={conv.id}
              href={`/agents/clients/${clientId}/agents/${agentId}?conversationId=${conv.id}`}
              className={`block px-3 py-2 text-xs hover:bg-muted truncate border-b transition-colors ${
                conv.id === conversationId ? 'bg-muted font-medium' : ''
              }`}
            >
              {conv.title ?? `Chat ${new Date(conv.createdAt).toLocaleDateString()}`}
              <span className="block text-muted-foreground">
                {conv._count.messages} messages
              </span>
            </Link>
          ))}
        </div>

        <div className="p-3 border-t">
          <Button asChild variant="ghost" size="sm" className="w-full justify-start gap-2">
            <Link href={`/agents/clients/${clientId}/agents/${agentId}/settings`}>
              <Settings2 className="w-4 h-4" />
              Agent settings
            </Link>
          </Button>
        </div>
      </aside>

      {/* Chat */}
      <div className="flex-1 min-w-0">
        <AgentChat
          conversationId={conversationId}
          agent={agent}
          initialMessages={initialMessages}
        />
      </div>
    </div>
  )
}
