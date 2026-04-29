import { getConversations } from '@/actions/agents/conversations'
import { notFound } from 'next/navigation'
import { MessageSquare } from 'lucide-react'
import prisma from '@/lib/prisma'
import { ConversationsTable } from '@/components/agents/ConversationsTable'
import { AgentsBreadcrumb } from '@/components/agents/AgentsBreadcrumb'

export const dynamic = 'force-dynamic'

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
    <div className="min-h-screen p-8" style={{ background: '#09090b' }}>
      <div className="mb-6">
        <AgentsBreadcrumb
          crumbs={[
            { label: 'Clients', href: '/agents' },
            { label: client.name, href: `/agents/clients/${clientId}` },
            { label: 'Conversations' },
          ]}
        />
        <div className="flex items-center gap-3">
          <div
            className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
            style={{ background: 'rgba(16,185,129,0.15)' }}
          >
            <MessageSquare className="w-4 h-4 text-emerald-400" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-white/95">Conversations</h1>
            <p className="text-xs text-white/40">{client.name}</p>
          </div>
        </div>
      </div>

      <ConversationsTable clientId={clientId} conversations={conversations} />
    </div>
  )
}
