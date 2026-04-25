import { Worker } from 'bullmq'
import { getRedisConnection } from '@/lib/agents/queue'

export function startSkillWorker() {
  const worker = new Worker(
    'skill-run',
    async (job) => {
      console.log('[skill-worker] job received:', job.name, job.id)
      // Phase 5: implement skill execution
    },
    { connection: getRedisConnection() }
  )
  worker.on('failed', (job, err) => console.error('[skill-worker] failed:', job?.id, err))
  return worker
}
