'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DocumentStatusBadge } from './DocumentStatusBadge'
import { deleteDocument, retryDocument } from '@/actions/agents/knowledge'
import { Trash2, RefreshCw, FileText } from 'lucide-react'
import type { KnowledgeDocumentWithChunkCount } from '@/types/agents'

interface Props {
  documents: KnowledgeDocumentWithChunkCount[]
}

export function DocumentList({ documents }: Props) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)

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
      <div className="text-center py-12 border rounded-lg text-muted-foreground">
        <FileText className="w-8 h-8 mx-auto mb-2 opacity-40" />
        <p>No documents yet. Upload a file, add a URL, or paste text above.</p>
      </div>
    )
  }

  return (
    <div className="space-y-2">
      {documents.map((doc) => (
        <div
          key={doc.id}
          className="flex items-center justify-between p-3 border rounded-lg gap-3"
        >
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-medium text-sm truncate">{doc.title}</span>
              <DocumentStatusBadge status={doc.status} />
              <span className="text-xs text-muted-foreground">{doc.sourceType}</span>
            </div>
            {doc.status === 'READY' && (
              <p className="text-xs text-muted-foreground mt-0.5">
                {doc._count.chunks} chunks · {doc.tokenCount?.toLocaleString()} tokens
              </p>
            )}
            {doc.status === 'FAILED' && doc.error && (
              <p className="text-xs text-destructive mt-0.5 truncate">{doc.error}</p>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {doc.status === 'FAILED' && (
              <Button
                variant="ghost" size="icon"
                disabled={busy === doc.id}
                onClick={() => handleRetry(doc.id)}
                title="Retry ingestion"
              >
                <RefreshCw className="w-4 h-4" />
              </Button>
            )}
            <Button
              variant="ghost" size="icon"
              disabled={busy === doc.id}
              onClick={() => handleDelete(doc.id)}
              className="text-destructive hover:text-destructive"
              title="Delete document"
            >
              <Trash2 className="w-4 h-4" />
            </Button>
          </div>
        </div>
      ))}
    </div>
  )
}
