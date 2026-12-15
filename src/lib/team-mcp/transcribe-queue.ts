// Transcription queue for recordings uploaded through the team MCP (design §5.6). Its own queue, so a
// long recording never holds an agent chat slot. The worker (`startTranscribeWorker`, one job at a
// time) starts where the agency-agent worker does (instrumentation.ts); without it a queued job waits.
import { Queue, Worker } from 'bullmq'
import { getRedisConnection, getWorkerRedisConnection } from '@/lib/agents/queue'
import { addWithTimeout } from '@/lib/platform/queue-add'
import { tenantDb } from '@/lib/tenant/db'

export const CLIENT_FILE_TRANSCRIBE_QUEUE = 'client-file-transcribe'
export const TRANSCRIPT_QUEUE_FAILED = "Transcription couldn't be queued. Try again."

export type TranscribeJob = { agencyId: string; fileId: string }

let queue: Queue<TranscribeJob> | null = null

/** Made on first use, so importing this module (the upload route, the file tools) opens no Redis connection. */
export function transcribeQueue(): Queue<TranscribeJob> {
  queue ??= new Queue<TranscribeJob>(CLIENT_FILE_TRANSCRIBE_QUEUE, {
    connection: getRedisConnection(),
    defaultJobOptions: { attempts: 1, removeOnComplete: 200, removeOnFail: 200 },
  })
  return queue
}

/**
 * Marks the file QUEUED and adds its job. When the add fails (Redis down) the file is FAILED with a
 * public reason, which `retry_transcript` can queue again. The job's own claim makes a late add harmless.
 */
export async function queueTranscript(agencyId: string, fileId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const db = tenantDb(agencyId)
  await db.clientFile.updateMany({ where: { id: fileId }, data: { transcriptStatus: 'QUEUED', transcriptError: null } })
  try {
    await addWithTimeout(transcribeQueue(), 'transcribe', { agencyId, fileId })
    return { ok: true }
  } catch (e) {
    console.error('[team-mcp] transcript queue failed:', e instanceof Error ? e.message : e)
    await db.clientFile.updateMany({ where: { id: fileId }, data: { transcriptStatus: 'FAILED', transcriptError: TRANSCRIPT_QUEUE_FAILED } })
    return { ok: false, error: TRANSCRIPT_QUEUE_FAILED }
  }
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300)

/**
 * One transcription at a time. On start, claims left by a crash more than 6 hours ago become FAILED
 * (retry_transcript can queue them again); the nightly sweep does the same. The job module is loaded
 * on use, so importing the queue (upload route, file tools) doesn't pull in ffmpeg or Drive.
 */
export function startTranscribeWorker(): void {
  import('./files')
    .then(({ failStaleTranscripts }) => failStaleTranscripts())
    .then((n) => {
      if (n) console.log(`[transcribe] ${n} stale transcript(s) marked failed`)
    })
    .catch((e) => console.error('[transcribe] stale sweep failed:', msg(e)))
  const worker = new Worker<TranscribeJob>(
    CLIENT_FILE_TRANSCRIBE_QUEUE,
    async (job) => {
      const { runTranscribeJob } = await import('./transcribe-job')
      await runTranscribeJob(job.data)
    },
    { connection: getWorkerRedisConnection(), concurrency: 1 },
  )
  worker.on('failed', (job, err) => console.error(`[transcribe] job for file ${job?.data.fileId} failed:`, msg(err)))
  worker.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code !== 'ECONNREFUSED' && err.code !== 'ENOTFOUND') console.error('[transcribe] worker error:', msg(err))
  })
}
