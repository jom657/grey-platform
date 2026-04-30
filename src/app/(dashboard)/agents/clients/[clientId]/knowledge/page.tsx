import { getDocuments } from '@/actions/agents/knowledge'
import { getClient } from '@/actions/agents/clients'
import { KnowledgeUploadForm } from '@/components/agents/KnowledgeUploadForm'
import { DocumentList } from '@/components/agents/DocumentList'
import { AgentsBreadcrumb } from '@/components/agents/AgentsBreadcrumb'
import { Card } from '@/components/ui/card'
import { BookOpen, Sparkles, Upload, FileText } from 'lucide-react'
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
    <div className="mx-auto w-full max-w-[1400px] p-4 sm:p-6 lg:p-8 space-y-6 sm:space-y-8">
      <AgentsBreadcrumb
        crumbs={[
          { label: 'Clients', href: '/agents' },
          { label: client.name, href: `/agents/clients/${clientId}` },
          { label: 'Knowledge Base' },
        ]}
      />

      {/* Header */}
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div className="flex items-start gap-4 min-w-0">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent/12 text-accent ring-1 ring-inset ring-accent/20 shadow-sm shrink-0">
            <BookOpen className="h-[19px] w-[19px]" strokeWidth={2} />
          </div>
          <div className="min-w-0 space-y-1.5">
            <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground/90">
              <Sparkles className="h-3 w-3 text-primary" />
              <span>{client.name}</span>
            </p>
            <h1 className="text-[24px] sm:text-[28px] lg:text-[30px] font-bold tracking-tight leading-tight">
              Knowledge Base
            </h1>
            <p className="text-sm text-muted-foreground inline-flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-500" />
                {readyCount} of {documents.length} ready
              </span>
              <span className="text-muted-foreground/50">·</span>
              <span>{totalChunks.toLocaleString()} chunks indexed</span>
            </p>
          </div>
        </div>
      </div>

      {/* Upload card */}
      <Card className="!py-0 relative overflow-hidden">
        <div className="pointer-events-none absolute -top-16 -right-16 h-36 w-36 rounded-full bg-accent/12 blur-3xl" />
        <div className="relative p-5 sm:p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent/12 text-accent ring-1 ring-inset ring-accent/20">
              <Upload className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-[14px] font-semibold tracking-tight">Add Document</h2>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                PDF, DOCX, XLSX, plain text, web URL, or pasted content.
              </p>
            </div>
          </div>
          <KnowledgeUploadForm
            clientId={clientId}
            videoEnabled={process.env.AGENTS_VIDEO_INGESTION_ENABLED === 'true'}
          />
        </div>
      </Card>

      {/* Documents */}
      <div className="space-y-3">
        <div className="flex items-center gap-3">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/12 text-primary ring-1 ring-inset ring-primary/20">
            <FileText className="h-[15px] w-[15px]" />
          </div>
          <h2 className="text-[15px] font-semibold tracking-tight">
            Documents <span className="text-muted-foreground font-normal">({documents.length})</span>
          </h2>
          <div className="flex-1 h-px bg-border/60" />
        </div>
        <DocumentList documents={documents} />
      </div>
    </div>
  )
}
