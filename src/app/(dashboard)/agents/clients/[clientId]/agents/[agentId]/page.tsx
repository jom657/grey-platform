export default async function AgentDetailPage({
  params,
}: {
  params: Promise<{ clientId: string; agentId: string }>
}) {
  const { agentId } = await params
  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold">Agent Chat</h1>
      <p className="text-muted-foreground mt-2">
        Coming in Phase 3 — agentId: {agentId}
      </p>
    </div>
  )
}
