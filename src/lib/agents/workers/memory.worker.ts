import { Worker } from 'bullmq'
import { getWorkerRedisConnection } from '@/lib/agents/queue'

export function startMemoryWorker() {
  const worker = new Worker(
    'memory',
    async (job) => {
      if (job.name === 'memory-extract') {
        const { conversationId } = job.data as { conversationId: string }
        const { extractMemoriesFromConversation } = await import('@/lib/agents/memory/extractor')
        await extractMemoriesFromConversation(conversationId)
      } else if (job.name === 'conversation-summarize') {
        const { conversationId } = job.data as { conversationId: string }
        const { summarizeConversationIfNeeded } = await import('@/lib/agents/memory/summarizer')
        await summarizeConversationIfNeeded(conversationId)
      }
    },
    { connection: getWorkerRedisConnection() }
  )

  worker.on('failed', (job, err) =>
    console.error('[memory-worker] failed:', job?.id, job?.name, err.message)
  )

  return worker
}
