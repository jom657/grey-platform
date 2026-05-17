'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DocumentStatusBadge } from './DocumentStatusBadge'
import { DocumentDetailDialog } from './DocumentDetailDialog'
import { deleteDocument, retryDocument } from '@/actions/agents/knowledge'
import { Trash2, RefreshCw, FileText, Eye } from 'lucide-react'
import type { KnowledgeDocumentWithChunkCount } from '@/types/agents'

interface Props {
  documents: KnowledgeDocumentWithChunkCount[]
}

function stageHint(stage: string | null | undefined): string {
  switch (stage) {
    case 'EXTRACTING':
      return 'Reading the file and pulling out text…'
    case 'CHUNKING':
      return 'Splitting text into semantic chunks…'
    case 'EMBEDDING':
      return 'Generating vector embeddings for retrieval…'
    case 'STORING':
      return 'Saving chunks to the knowledge base…'
    default:
      return 'Working…'
  }
}

export function DocumentList({ documents }: Props) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [previewId, setPreviewId] = useState<string | null>(null)

  // Poll while any doc is still working — server action revalidatePath won't
  // catch updates emitted by the background pipeline.
  const hasInflight = documents.some(
    (d) => d.status === 'QUEUED' || d.status === 'PROCESSING',
  )
  useEffect(() => {
    if (!hasInflight) return
    const interval = setInterval(() => router.refresh(), 2500)
    return () => clearInterval(interval)
  }, [hasInflight, router])

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this document and all its chunks?')) return
    setBusy(id)
    try {
      await deleteDocument(id)
      toast.success('Document deleted')
      router.refresh()
    } finally {
      setBusy(null)
    }
  }

  const handleRetry = async (id: string) => {
    setBusy(id)
    try {
      await retryDocument(id)
      toast.success('Re-ingestion queued')
      router.refresh()
    } finally {
      setBusy(null)
    }
  }

  if (documents.length === 0) {
    return (
      <div className="relative isolate overflow-hidden rounded-2xl ring-1 ring-border/70 dark:ring-foreground/[0.08] bg-gradient-to-b from-accent/[0.04] via-card to-card dark:bg-card dark:bg-gradient-to-b dark:from-foreground/[0.09] dark:via-foreground/[0.03] dark:to-foreground/[0.015]">
        <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-accent/50 to-transparent" />
        <span aria-hidden className="pointer-events-none absolute -top-20 -right-20 h-40 w-40 rounded-full bg-accent/[0.08] blur-3xl" />
        <div className="relative flex flex-col items-center justify-center text-center py-12 px-6">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent/12 text-accent ring-1 ring-inset ring-accent/20 mb-3">
            <FileText className="h-5 w-5" />
          </div>
          <p className="text-sm font-semibold text-foreground">No documents yet</p>
          <p className="text-[12px] text-muted-foreground mt-1 max-w-sm">
            Upload a file, add a URL, or paste text above.
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="relative isolate overflow-hidden rounded-2xl ring-1 ring-border/70 dark:ring-foreground/[0.08] bg-gradient-to-b from-accent/[0.04] via-card to-card dark:bg-card dark:bg-gradient-to-b dark:from-foreground/[0.09] dark:via-foreground/[0.03] dark:to-foreground/[0.015] shadow-[0_1px_3px_0_oklch(0_0_0_/_0.04),0_12px_30px_-14px_oklch(0_0_0_/_0.10)] dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.06)_inset,0_-1px_0_0_oklch(0_0_0_/_0.2)_inset,0_16px_36px_-18px_oklch(0_0_0_/_0.5)]">
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-accent/50 to-transparent" />
      <span aria-hidden className="pointer-events-none absolute -top-20 -right-20 h-40 w-40 rounded-full bg-accent/[0.08] blur-3xl" />

      <div className="relative">
        {documents.map((doc) => (
          <div
            key={doc.id}
            className="group relative flex items-center justify-between gap-3 px-4 sm:px-5 py-3 border-b border-border/30 last:border-0 transition-colors hover:bg-muted/30 after:content-[''] after:absolute after:left-0 after:top-1.5 after:bottom-1.5 after:w-[2px] after:rounded-r-full after:bg-gradient-to-b after:from-accent/0 after:via-accent after:to-accent/0 after:opacity-0 after:transition-opacity after:duration-300 hover:after:opacity-100 after:pointer-events-none"
          >
            <button
              type="button"
              onClick={() => setPreviewId(doc.id)}
              className="min-w-0 flex-1 text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 rounded-md -mx-1 px-1"
              title="View extracted chunks"
            >
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[13.5px] font-semibold truncate leading-tight group-hover:text-accent transition-colors">{doc.title}</span>
                <DocumentStatusBadge
                  status={doc.status}
                  processingStage={doc.processingStage}
                  chunksEmbedded={doc.chunksEmbedded}
                  chunkCount={doc.chunkCount}
                />
                <span className="text-[10px] uppercase tracking-[0.08em] text-muted-foreground font-medium">{doc.sourceType}</span>
              </div>
              {doc.status === 'PROCESSING' && (
                <p className="text-[11.5px] text-muted-foreground mt-1 leading-tight">
                  {stageHint(doc.processingStage)}
                </p>
              )}
              {doc.status === 'READY' && (
                <p className="text-[11.5px] text-muted-foreground mt-1 leading-tight tabular-nums">
                  {doc._count.chunks} chunks · {doc.tokenCount?.toLocaleString()} tokens
                </p>
              )}
              {doc.status === 'FAILED' && doc.error && (
                <p className="text-[11.5px] text-rose-500 mt-1 truncate leading-tight">{doc.error}</p>
              )}
            </button>

            <div className="flex items-center gap-1 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
              <Button
                variant="ghost" size="icon"
                onClick={() => setPreviewId(doc.id)}
                title="View extracted chunks"
                className="h-8 w-8 hover:bg-accent/12 hover:text-accent"
              >
                <Eye className="h-3.5 w-3.5" />
              </Button>
              {doc.status === 'FAILED' && (
                <Button
                  variant="ghost" size="icon"
                  disabled={busy === doc.id}
                  onClick={() => handleRetry(doc.id)}
                  title="Retry ingestion"
                  className="h-8 w-8 hover:bg-accent/12 hover:text-accent"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </Button>
              )}
              <Button
                variant="ghost" size="icon"
                disabled={busy === doc.id}
                onClick={() => handleDelete(doc.id)}
                className="h-8 w-8 text-rose-500/70 hover:bg-rose-500/12 hover:text-rose-500"
                title="Delete document"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        ))}
      </div>
      <DocumentDetailDialog documentId={previewId} onClose={() => setPreviewId(null)} />
    </div>
  )
}
