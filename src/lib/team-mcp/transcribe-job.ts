// Transcribes a recording uploaded through the team MCP (design §5.6). The recording is streamed from
// Drive to a temp dir (never held in memory), turned into a small 16 kHz mono mp3, cut into 20-minute
// pieces, and each piece is transcribed in order. The text is saved as "<name>.<fileId>.transcript.txt"
// beside the recording in the client's Uploads folder (the file id keeps two same-named recordings
// apart, since the save replaces by name), through the same Drive login and safe-mode reason as
// the upload. The temp dir is removed when the job ends, either way. Never logs transcript text.
import { mkdtemp, rm } from 'fs/promises'
import { tmpdir } from 'os'
import path from 'path'
import { downloadToFile, uploadReplace } from '@/lib/blog/video/drive'
import { extractAudioToMp3, splitAudio } from '@/lib/agents/ingestion/extractors/ffmpeg'
import { transcribeFile } from '@/lib/agents/ingestion/extractors/transcribe'
import { TRANSCRIBE_FAILED, UPLOAD_OUT, claimTranscript, finishTranscript, uploadFolderFor } from './files'
import type { TranscribeJob } from './transcribe-queue'

export { TRANSCRIBE_FAILED }
export const MAX_SEGMENTS = 12 // 4 hours of 20-minute pieces
export const TOO_LONG = 'This recording is too long to transcribe.'
/** A download that hangs must not hold the one transcription slot forever. */
const DOWNLOAD_TIMEOUT_MS = 30 * 60_000
/** ffmpeg limits: a stuck run is killed, so it can't hold the slot either. */
const EXTRACT_TIMEOUT_MS = 30 * 60_000
const SPLIT_TIMEOUT_MS = 10 * 60_000

/** The transcript's file name in Uploads: one per recording, so a retry replaces only its own. */
export function transcriptFileName(name: string, fileId: string): string {
  return `${name}.${fileId}.transcript.txt`
}

export type TranscribeDeps = {
  uploadFolderFor: typeof uploadFolderFor
  downloadToFile: typeof downloadToFile
  extractAudioToMp3: typeof extractAudioToMp3
  splitAudio: typeof splitAudio
  transcribeFile: typeof transcribeFile
  uploadReplace: typeof uploadReplace
}
const DEFAULT_DEPS: TranscribeDeps = { uploadFolderFor, downloadToFile, extractAudioToMp3, splitAudio, transcribeFile, uploadReplace }

const short = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300)

export async function runTranscribeJob(job: TranscribeJob, deps: Partial<TranscribeDeps> = {}): Promise<void> {
  const d = { ...DEFAULT_DEPS, ...deps }
  const { agencyId, fileId } = job
  // Through tenantDb(agencyId): a file of another agency, not STORED, not a recording, not QUEUED or
  // already claimed by another job is left alone.
  const file = await claimTranscript(agencyId, fileId)
  if (!file) return
  const fail = (error: string) => finishTranscript(agencyId, fileId, file.claim, { error })

  let dir: string | null = null
  try {
    if (!file.driveFileId) throw new Error('stored file has no Drive id')
    const folder = await d.uploadFolderFor(agencyId, file.clientAccountId)
    if ('refusal' in folder) {
      console.warn(`[transcribe] file ${fileId}: Drive refused (${folder.refusal})`)
      await fail(TRANSCRIBE_FAILED)
      return
    }
    const owner = { clientAccountId: file.clientAccountId }

    dir = await mkdtemp(path.join(tmpdir(), 'transcribe-'))
    const source = path.join(dir, 'source')
    await d.downloadToFile(file.driveFileId, owner, source, { ...UPLOAD_OUT, signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) })
    const audio = path.join(dir, 'audio.mp3')
    await d.extractAudioToMp3(source, audio, { timeoutMs: EXTRACT_TIMEOUT_MS })
    await rm(source, { force: true }) // the original can be large; only the mp3 is needed from here
    const pieces = await d.splitAudio(audio, dir, 'piece', { timeoutMs: SPLIT_TIMEOUT_MS })
    if (pieces.length > MAX_SEGMENTS) {
      console.warn(`[transcribe] file ${fileId}: ${pieces.length} pieces, over the limit`)
      await fail(TOO_LONG)
      return
    }

    const texts: string[] = []
    for (const piece of pieces) {
      const text = (await d.transcribeFile(piece)).trim()
      if (text) texts.push(text)
    }
    const saved = await d.uploadReplace(
      folder.folderId, transcriptFileName(file.name, fileId), 'text/plain', Buffer.from(texts.join('\n\n'), 'utf8'), owner, UPLOAD_OUT,
    )
    if (!(await finishTranscript(agencyId, fileId, file.claim, { transcriptDriveFileId: saved.id }))) {
      console.warn(`[transcribe] file ${fileId}: claim lost before finishing`)
    }
  } catch (e) {
    console.error(`[transcribe] file ${fileId} failed:`, short(e))
    await fail(TRANSCRIBE_FAILED).catch((err) => console.error(`[transcribe] file ${fileId}: marking FAILED failed:`, short(err)))
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch((e) => console.error(`[transcribe] temp dir not removed:`, short(e)))
  }
}
