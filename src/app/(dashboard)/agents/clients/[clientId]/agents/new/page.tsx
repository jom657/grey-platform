import { AgentForm } from '@/components/agents/AgentForm'
import { AgentsBreadcrumb } from '@/components/agents/AgentsBreadcrumb'
import { getClient } from '@/actions/agents/clients'
import { notFound } from 'next/navigation'
import { Bot, Sparkles } from 'lucide-react'

export default async function NewAgentPage({
  params,
}: {
  params: Promise<{ clientId: string }>
}) {
  const { clientId } = await params
  const client = await getClient(clientId)
  if (!client) notFound()

  return (
    <div className="mx-auto w-full max-w-[1400px] p-4 sm:p-6 lg:p-8 space-y-6 sm:space-y-8">
      <AgentsBreadcrumb
        crumbs={[
          { label: 'Clients', href: '/agents' },
          { label: client.name, href: `/agents/clients/${clientId}` },
          { label: 'New Agent' },
        ]}
      />

      {/* Header */}
      <div className="flex items-start gap-4 min-w-0">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20 shadow-sm shrink-0">
          <Bot className="h-[19px] w-[19px]" strokeWidth={2} />
        </div>
        <div className="min-w-0 space-y-1.5">
          <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground/90">
            <Sparkles className="h-3 w-3 text-primary" />
            <span>{client.name}</span>
          </p>
          <h1 className="text-[24px] sm:text-[28px] lg:text-[30px] font-bold tracking-tight leading-tight">
            New Agent
          </h1>
          <p className="text-sm text-muted-foreground">
            Define the role, system prompt, and model for this agent.
          </p>
        </div>
      </div>

      <AgentForm clientId={clientId} />
    </div>
  )
}
