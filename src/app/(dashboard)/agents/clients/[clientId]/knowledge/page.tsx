export default async function KnowledgePage({
  params,
}: {
  params: Promise<{ clientId: string }>
}) {
  const { clientId } = await params
  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold">Knowledge Base</h1>
      <p className="text-muted-foreground mt-2">
        Coming in Phase 2 — clientId: {clientId}
      </p>
    </div>
  )
}
