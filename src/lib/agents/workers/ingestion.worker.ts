import { Worker } from 'bullmq'
import { getWorkerRedisConnection } from '@/lib/agents/queue'
import { ingestDocument } from '@/lib/agents/ingestion/pipeline'

export function startIngestionWorker() {
  const worker = new Worker(
    'doc-ingestion',
    async (job) => {
      const { documentId } = job.data as { documentId: string }
      console.log('[ingestion-worker] processing document:', documentId)
      await ingestDocument(documentId)
      console.log('[ingestion-worker] done:', documentId)
    },
    { connection: getWorkerRedisConnection(), concurrency: 2 }
  )
  worker.on('failed', (job, err) =>
    console.error('[ingestion-worker] failed:', job?.id, err.message)
  )
  return worker
}
