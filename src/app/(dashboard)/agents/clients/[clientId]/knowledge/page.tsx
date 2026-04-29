import { getDocuments } from '@/actions/agents/knowledge'
import { getClient } from '@/actions/agents/clients'
import { KnowledgeUploadForm } from '@/components/agents/KnowledgeUploadForm'
import { DocumentList } from '@/components/agents/DocumentList'
import { AgentsBreadcrumb } from '@/components/agents/AgentsBreadcrumb'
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
    <div className="p-8 space-y-6">
      <div>
        <AgentsBreadcrumb
          crumbs={[
            { label: 'Clients', href: '/agents' },
            { label: client.name, href: `/agents/clients/${clientId}` },
            { label: 'Knowledge Base' },
          ]}
        />
        <h1 className="text-2xl font-semibold tracking-tight text-white/95">Knowledge Base</h1>
        <p className="text-sm text-white/40 mt-1">
          {readyCount} of {documents.length} documents ready · {totalChunks.toLocaleString()} chunks indexed
        </p>
      </div>

      <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-5 space-y-3">
        <h2 className="text-xs font-semibold text-white/50 uppercase tracking-wider">Add Document</h2>
        <KnowledgeUploadForm
          clientId={clientId}
          videoEnabled={process.env.AGENTS_VIDEO_INGESTION_ENABLED === 'true'}
        />
      </div>

      <div>
        <h2 className="text-sm font-semibold text-white/50 uppercase tracking-wider mb-3">
          Documents ({documents.length})
        </h2>
        <DocumentList documents={documents} />
      </div>
    </div>
  )
}
