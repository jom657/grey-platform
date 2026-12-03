import { Worker } from 'bullmq'
import { getWorkerRedisConnection } from '@/lib/agents/queue'

export function startSkillWorker() {
  const worker = new Worker(
    'skill-run',
    async (job) => {
      if (job.name === 'execute-skill') {
        const { skillRunId } = job.data as { skillRunId: string }
        const { executeSkill } = await import('@/lib/agents/skills/executor')
        await executeSkill(skillRunId)
      }
    },
    { connection: getWorkerRedisConnection() }
  )

  worker.on('failed', (job, err) =>
    console.error('[skill-worker] failed:', job?.id, job?.name, err.message)
  )

  return worker
}
