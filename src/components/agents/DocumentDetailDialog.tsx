'use client'

import { useEffect, useState } from 'react'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/ui/dialog'
import { Loader2, AlertTriangle, FileText, CheckCircle2 } from 'lucide-react'
import { getDocumentDetail, type DocumentDetail } from '@/actions/agents/knowledge'

interface Props {
  documentId: string | null
  onClose: () => void
}

export function DocumentDetailDialog({ documentId, onClose }: Props) {
  const [detail, setDetail] = useState<DocumentDetail | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!documentId) {
      setDetail(null)
      setError(null)
      return
    }
    let cancelled = false
    setLoading(true)
    setError(null)
    getDocumentDetail(documentId)
      .then((d) => {
        if (!cancelled) setDetail(d)
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [documentId])

  const open = documentId !== null

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className="max-w-3xl max-h-[85vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-accent" />
            {detail?.title ?? 'Document'}
          </DialogTitle>
          <DialogDescription>
            What the embedder actually stored. Use this to confirm extraction
            worked — empty or login-wall content here means the source needs
            to be re-uploaded as PASTED text or a file.
          </DialogDescription>
        </DialogHeader>

        {loading && (
          <div className="flex items-center justify-center py-12 text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin mr-2" />
            <span className="text-sm">Loading chunks…</span>
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2 p-3 rounded-lg bg-rose-500/10 ring-1 ring-inset ring-rose-500/30 text-rose-500 text-sm">
            <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {detail && !loading && !error && (
          <div className="flex-1 overflow-y-auto min-h-0 space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
              <Meta label="Source" value={detail.sourceType} />
              <Meta label="Status" value={detail.status} />
              <Meta label="Chunks" value={String(detail.chunks.length)} />
              <Meta label="Tokens" value={detail.tokenCount?.toLocaleString() ?? '—'} />
            </div>

            {detail.sourceType === 'URL' && (
              <div className="text-[11.5px] text-muted-foreground break-all">
                URL: <span className="text-foreground/80">{detail.sourceRef}</span>
              </div>
            )}

            {detail.status === 'FAILED' && detail.error && (
              <div className="flex items-start gap-2 p-3 rounded-lg bg-rose-500/10 ring-1 ring-inset ring-rose-500/30 text-rose-500 text-sm">
                <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                <span>{detail.error}</span>
              </div>
            )}

            {detail.chunks.length === 0 ? (
              <div className="flex items-center justify-center py-12 text-muted-foreground text-sm">
                No chunks stored for this document yet.
              </div>
            ) : (
              <div className="space-y-2">
                {detail.chunks.map((c) => (
                  <div
                    key={c.id}
                    className="rounded-lg border border-border/60 bg-muted/30 p-3"
                  >
                    <div className="flex items-center gap-2 mb-1.5">
                      <span className="text-[10px] uppercase tracking-wider font-semibold text-muted-foreground">
                        Chunk {c.chunkIndex + 1}
                      </span>
                      <span className="text-[10px] text-muted-foreground tabular-nums">
                        {c.tokenCount} tokens
                      </span>
                      {c.hasEmbedding ? (
                        <span className="inline-flex items-center gap-1 text-[10px] text-emerald-500">
                          <CheckCircle2 className="h-3 w-3" /> embedded
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[10px] text-amber-500">
                          <AlertTriangle className="h-3 w-3" /> no embedding
                        </span>
                      )}
                    </div>
                    <p className="text-[12.5px] whitespace-pre-wrap leading-relaxed text-foreground/90 font-mono">
                      {c.content}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md bg-muted/40 px-2.5 py-1.5 ring-1 ring-inset ring-border/50">
      <div className="text-[9.5px] uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className="text-[12px] font-semibold text-foreground tabular-nums">{value}</div>
    </div>
  )
}
