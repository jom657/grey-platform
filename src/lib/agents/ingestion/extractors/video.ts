import { unlink, mkdir } from 'fs/promises'
import { existsSync } from 'fs'
import path from 'path'
import { randomUUID } from 'crypto'
import { extractAudioToMp3 } from './ffmpeg'
import { transcribeFile } from './transcribe'
import { isTranscribeServiceConfigured } from './transcribe-service'

function ensureEnabled() {
  if (process.env.AGENTS_VIDEO_INGESTION_ENABLED !== 'true') {
    throw new Error('Video ingestion is disabled. Set AGENTS_VIDEO_INGESTION_ENABLED=true to enable.')
  }
  // A transcriber must be available: the self-hosted service OR an OpenAI key.
  if (!isTranscribeServiceConfigured() && !process.env.OPENAI_API_KEY) {
    throw new Error(
      'No transcriber configured. Set TRANSCRIBE_SERVICE_URL + TRANSCRIBE_SERVICE_TOKEN, or OPENAI_API_KEY.',
    )
  }
}

// Extract audio from a video file, then transcribe it.
export async function extractVideo(filePath: string): Promise<string> {
  ensureEnabled()
  const tmpDir = path.join(process.cwd(), 'uploads', 'tmp')
  if (!existsSync(tmpDir)) await mkdir(tmpDir, { recursive: true })
  const audioPath = path.join(tmpDir, `${randomUUID()}.mp3`)
  try {
    await extractAudioToMp3(filePath, audioPath)
    return await transcribeFile(audioPath)
  } finally {
    await unlink(audioPath).catch(() => {})
  }
}

// Transcribe a standalone audio file directly (the transcriber handles size).
export async function extractAudio(filePath: string): Promise<string> {
  ensureEnabled()
  return transcribeFile(filePath)
}
