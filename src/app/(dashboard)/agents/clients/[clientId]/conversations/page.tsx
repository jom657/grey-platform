import { getConversations } from '@/actions/agents/conversations'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { MessageSquare } from 'lucide-react'
import prisma from '@/lib/prisma'

export default async function ConversationsPage({
  params,
}: {
  params: Promise<{ clientId: string }>
}) {
  const { clientId } = await params

  const client = await prisma.client.findUnique({ where: { id: clientId }, select: { name: true } })
  if (!client) notFound()

  const conversations = await getConversations(clientId)

  return (
    <div className="p-6 space-y-4">
      <h1 className="text-2xl font-bold">Conversations — {client.name}</h1>

      {conversations.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          No conversations yet. Start chatting with an agent.
        </p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {conversations.map((conv) => (
            <Link
              key={conv.id}
              href={`/agents/clients/${clientId}/agents/${conv.agentId}?conversationId=${conv.id}`}
            >
              <Card className="hover:shadow-md transition-shadow cursor-pointer">
                <CardHeader className="pb-1">
                  <CardTitle className="text-sm flex items-center gap-2">
                    <span>{conv.agent.avatarEmoji ?? '🤖'}</span>
                    {conv.title ?? `Chat with ${conv.agent.name}`}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="flex items-center gap-1 text-xs text-muted-foreground">
                    <MessageSquare className="w-3 h-3" />
                    {conv._count.messages} messages ·{' '}
                    {new Date(conv.updatedAt).toLocaleDateString()}
                  </div>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
