export default async function ConversationsPage({
  params,
}: {
  params: Promise<{ clientId: string }>
}) {
  const { clientId } = await params
  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold">Conversations</h1>
      <p className="text-muted-foreground mt-2">
        Coming in Phase 3 — clientId: {clientId}
      </p>
    </div>
  )
}
