import { notFound } from 'next/navigation'
import { getAgent } from '@/actions/agents/agents'
import { AgentForm } from '@/components/agents/AgentForm'

export default async function AgentSettingsPage({
  params,
}: {
  params: Promise<{ clientId: string; agentId: string }>
}) {
  const { clientId, agentId } = await params
  const agent = await getAgent(agentId)
  if (!agent) notFound()

  return (
    <div className="p-6 space-y-4">
      <h1 className="text-2xl font-bold">Agent Settings — {agent.name}</h1>
      <AgentForm clientId={clientId} agent={agent} />
    </div>
  )
}
