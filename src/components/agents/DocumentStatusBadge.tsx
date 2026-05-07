import { Badge } from '@/components/ui/badge'
import { Loader2 } from 'lucide-react'

const STAGE_LABEL: Record<string, string> = {
  EXTRACTING: 'Extracting text',
  CHUNKING: 'Chunking',
  EMBEDDING: 'Embedding',
  STORING: 'Storing chunks',
}

interface Props {
  status: string
  processingStage?: string | null
  chunksEmbedded?: number | null
  chunkCount?: number | null
}

export function DocumentStatusBadge({
  status,
  processingStage,
  chunksEmbedded,
  chunkCount,
}: Props) {
  if (status === 'QUEUED') {
    return (
      <Badge variant="secondary" className="gap-1.5">
        <Loader2 className="h-3 w-3 animate-spin" />
        Queued
      </Badge>
    )
  }

  if (status === 'PROCESSING') {
    const stageLabel = processingStage ? STAGE_LABEL[processingStage] : null
    const showProgress =
      processingStage === 'EMBEDDING' &&
      typeof chunksEmbedded === 'number' &&
      typeof chunkCount === 'number' &&
      chunkCount > 0
    return (
      <Badge variant="default" className="gap-1.5 bg-primary/15 text-primary ring-1 ring-inset ring-primary/30 hover:bg-primary/15">
        <Loader2 className="h-3 w-3 animate-spin" />
        {stageLabel ?? 'Processing'}
        {showProgress && (
          <span className="tabular-nums opacity-80">
            · {chunksEmbedded}/{chunkCount}
          </span>
        )}
      </Badge>
    )
  }

  if (status === 'READY') {
    return (
      <Badge
        variant="secondary"
        className="bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 ring-1 ring-inset ring-emerald-500/30"
      >
        Ready
      </Badge>
    )
  }

  if (status === 'FAILED') {
    return <Badge variant="destructive">Failed</Badge>
  }

  return <Badge variant="secondary">{status}</Badge>
}
