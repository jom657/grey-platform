import { getDocuments } from '@/actions/agents/knowledge'
import { getClient } from '@/actions/agents/clients'
import { KnowledgeUploadForm } from '@/components/agents/KnowledgeUploadForm'
import { DocumentList } from '@/components/agents/DocumentList'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { notFound } from 'next/navigation'

export default async function KnowledgePage({
  params,
}: {
  params: Promise<{ clientId: string }>
}) {
  const { clientId } = await params
  const [client, documents] = await Promise.all([
    getClient(clientId),
    getDocuments(clientId),
  ])
  if (!client) notFound()

  const readyCount = documents.filter((d) => d.status === 'READY').length
  const totalChunks = documents.reduce((s, d) => s + d._count.chunks, 0)

  return (
    <div className="p-6 space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-bold">Knowledge Base</h1>
        <p className="text-muted-foreground text-sm mt-1">
          {client.name} · {readyCount} of {documents.length} documents ready · {totalChunks.toLocaleString()} chunks indexed
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Add Document</CardTitle>
        </CardHeader>
        <CardContent>
          <KnowledgeUploadForm
            clientId={clientId}
            videoEnabled={process.env.AGENTS_VIDEO_INGESTION_ENABLED === 'true'}
          />
        </CardContent>
      </Card>

      <div>
        <h2 className="text-base font-semibold mb-3">Documents ({documents.length})</h2>
        <DocumentList documents={documents} />
      </div>
    </div>
  )
}
