import { AgentForm } from '@/components/agents/AgentForm'
import { AgentsBreadcrumb } from '@/components/agents/AgentsBreadcrumb'
import { getClient } from '@/actions/agents/clients'
import { notFound } from 'next/navigation'

export default async function NewAgentPage({
  params,
}: {
  params: Promise<{ clientId: string }>
}) {
  const { clientId } = await params
  const client = await getClient(clientId)
  if (!client) notFound()

  return (
    <div className="p-8 space-y-1">
      <AgentsBreadcrumb
        crumbs={[
          { label: 'Clients', href: '/agents' },
          { label: client.name, href: `/agents/clients/${clientId}` },
          { label: 'New Agent' },
        ]}
      />
      <h1 className="text-2xl font-semibold tracking-tight text-white/95 mb-6">New Agent</h1>
      <AgentForm clientId={clientId} />
    </div>
  )
}
