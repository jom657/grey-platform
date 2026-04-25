import { Worker } from 'bullmq'
import { getRedisConnection } from '@/lib/agents/queue'

export function startIngestionWorker() {
  const worker = new Worker(
    'doc-ingestion',
    async (job) => {
      console.log('[ingestion-worker] job received:', job.name, job.id)
      // Phase 2: implement PDF, DOCX, URL, video ingestion
    },
    { connection: getRedisConnection() }
  )
  worker.on('failed', (job, err) => console.error('[ingestion-worker] failed:', job?.id, err))
  return worker
}
