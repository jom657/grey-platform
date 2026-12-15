// The transcription worker for recordings uploaded through the team MCP (design §5.6). Kept apart from
// the queue (transcribe-queue.ts) so the producer's fail-fast connection and the worker's connection
// never share a file. One job at a time; started where the agency-agent worker starts (instrumentation.ts).
import { readdir, rm, stat } from 'fs/promises'
import { tmpdir } from 'os'
import path from 'path'
import { Worker } from 'bullmq'
import { getWorkerRedisConnection } from '@/lib/agents/queue'
import { CLIENT_FILE_TRANSCRIBE_QUEUE, type TranscribeJob } from './transcribe-queue'

/** The temp dirs runTranscribeJob makes (`mkdtemp(<tmp>/transcribe-)`). */
const TEMP_PREFIX = 'transcribe-'
const OLD_TEMP_MS = 6 * 60 * 60_000

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300)

/**
 * Best effort: deletes `transcribe-*` directories in `base` (the OS temp dir) older than 6 hours, left
 * by a job that died before its own cleanup. Only that exact prefix, only directories. Never throws.
 */
export async function cleanOldTranscribeDirs(base: string = tmpdir(), now: number = Date.now()): Promise<number> {
  let removed = 0
  try {
    const entries = await readdir(base, { withFileTypes: true })
    for (const e of entries) {
      if (!e.isDirectory() || !e.name.startsWith(TEMP_PREFIX)) continue
      const full = path.join(base, e.name)
      try {
        if (now - (await stat(full)).mtimeMs <= OLD_TEMP_MS) continue
        await rm(full, { recursive: true, force: true })
        removed++
      } catch (err) {
        console.error('[transcribe] old temp dir not removed:', msg(err))
      }
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') console.error('[transcribe] temp dir cleanup failed:', msg(err))
  }
  return removed
}

/**
 * Before the worker takes jobs, every claimed row is released (a restart mid-job left it claimed), so
 * the job BullMQ delivers again can claim it; a failed release is logged and the worker starts anyway.
 * Old temp dirs are cleaned in the background. The job module is loaded on use, so starting the worker
 * doesn't pull in ffmpeg or Drive until a job runs.
 */
export async function startTranscribeWorker(): Promise<Worker<TranscribeJob>> {
  try {
    const { releaseTranscriptClaims } = await import('./files')
    const n = await releaseTranscriptClaims()
    if (n) console.log(`[transcribe] ${n} interrupted transcript(s) released for their jobs`)
  } catch (e) {
    console.error('[transcribe] releasing claims failed:', msg(e))
  }
  void cleanOldTranscribeDirs().then((n) => {
    if (n) console.log(`[transcribe] ${n} old temp dir(s) removed`)
  })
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
  return worker
}
