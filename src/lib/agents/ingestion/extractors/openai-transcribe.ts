import { readFile, unlink, mkdir } from 'fs/promises'
import { existsSync } from 'fs'
import path from 'path'
import { randomUUID } from 'crypto'
import OpenAI from 'openai'
import { extractAudioToMp3 } from './ffmpeg'

const WHISPER_MAX_BYTES = 25 * 1024 * 1024 // OpenAI Whisper API limit

const MIME_BY_EXT: Record<string, string> = {
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4',
  ogg: 'audio/ogg', webm: 'audio/webm', flac: 'audio/flac',
}

// Transcribe a local audio file via the OpenAI whisper-1 API. If the file is
// over the 25 MB API limit, re-encode it to a small mp3 and retry once.
export async function transcribeWithOpenAI(filePath: string): Promise<string> {
  const apiKey = process.env.OPENAI_API_KEY
  if (!apiKey) throw new Error('OPENAI_API_KEY is required for transcription via OpenAI Whisper.')

  const buffer = await readFile(filePath)
  if (buffer.length > WHISPER_MAX_BYTES) {
    const tmpDir = path.join(process.cwd(), 'uploads', 'tmp')
    if (!existsSync(tmpDir)) await mkdir(tmpDir, { recursive: true })
    const reEncoded = path.join(tmpDir, `${randomUUID()}.mp3`)
    try {
      await extractAudioToMp3(filePath, reEncoded)
      const smaller = await readFile(reEncoded)
      if (smaller.length > WHISPER_MAX_BYTES) {
        throw new Error(
          `Audio is ${(smaller.length / 1024 / 1024).toFixed(1)} MB after re-encode — exceeds the 25 MB OpenAI limit. Use the self-hosted service or a shorter clip.`,
        )
      }
      return await sendToOpenAI(apiKey, reEncoded, smaller)
    } finally {
      await unlink(reEncoded).catch(() => {})
    }
  }
  return sendToOpenAI(apiKey, filePath, buffer)
}

async function sendToOpenAI(apiKey: string, filePath: string, buffer: Buffer): Promise<string> {
  const client = new OpenAI({ apiKey })
  const { toFile } = await import('openai')
  const ext = path.extname(filePath).slice(1).toLowerCase() || 'mp3'
  const audioFile = await toFile(buffer, path.basename(filePath), { type: MIME_BY_EXT[ext] ?? 'audio/mpeg' })
  const response = await client.audio.transcriptions.create({
    model: 'whisper-1',
    file: audioFile,
    response_format: 'text',
  })
  return typeof response === 'string' ? response : (response as { text: string }).text
}
