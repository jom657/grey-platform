import { getConversations } from '@/actions/agents/conversations'
import { notFound } from 'next/navigation'
import { MessageSquare, Sparkles } from 'lucide-react'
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
    <div className="mx-auto w-full max-w-[1400px] p-4 sm:p-6 lg:p-8 space-y-6 sm:space-y-8">
      <AgentsBreadcrumb
        crumbs={[
          { label: 'Clients', href: '/agents' },
          { label: client.name, href: `/agents/clients/${clientId}` },
          { label: 'Conversations' },
        ]}
      />

      {/* Header */}
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div className="flex items-start gap-4 min-w-0">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-500 ring-1 ring-inset ring-emerald-500/20 shadow-sm shrink-0">
            <MessageSquare className="h-[19px] w-[19px]" strokeWidth={2} />
          </div>
          <div className="min-w-0 space-y-1.5">
            <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground/90">
              <Sparkles className="h-3 w-3 text-primary" />
              <span>{client.name}</span>
            </p>
            <h1 className="text-[24px] sm:text-[28px] lg:text-[30px] font-bold tracking-tight leading-tight">
              Conversations
            </h1>
            <p className="text-sm text-muted-foreground">
              All chat sessions across this client&apos;s agents.
            </p>
          </div>
        </div>
      </div>

      <ConversationsTable clientId={clientId} conversations={conversations} />
    </div>
  )
}
