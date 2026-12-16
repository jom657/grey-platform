// Transcription queue for recordings uploaded through the team MCP (design §5.6). Its own queue, so a
// long recording never holds an agent chat slot. The worker lives in transcribe-worker.ts (producer and
// worker connections stay in separate files); it starts where the agency-agent worker does
// (instrumentation.ts); without it a queued job waits.
import { Queue } from 'bullmq'
import { getRedisConnection } from '@/lib/agents/queue'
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
