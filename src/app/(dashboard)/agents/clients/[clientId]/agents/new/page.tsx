import { AgentForm } from '@/components/agents/AgentForm'

export default async function NewAgentPage({
  params,
}: {
  params: Promise<{ clientId: string }>
}) {
  const { clientId } = await params
  return (
    <div className="p-6 space-y-4">
      <h1 className="text-2xl font-bold">New Agent</h1>
      <AgentForm clientId={clientId} />
    </div>
  )
}
