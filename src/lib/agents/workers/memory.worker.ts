import { Worker } from 'bullmq'
import { getRedisConnection } from '@/lib/agents/queue'

export function startMemoryWorker() {
  const worker = new Worker(
    'memory',
    async (job) => {
      console.log('[memory-worker] job received:', job.name, job.id)
      // Phase 4: implement memory extraction + conversation summarization
    },
    { connection: getRedisConnection() }
  )
  worker.on('failed', (job, err) => console.error('[memory-worker] failed:', job?.id, err))
  return worker
}
