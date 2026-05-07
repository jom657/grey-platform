import { spawn } from 'child_process'
import { writeFile, unlink, readFile, mkdir } from 'fs/promises'
import { existsSync } from 'fs'
import path from 'path'
import { randomUUID } from 'crypto'
import OpenAI from 'openai'

const WHISPER_MAX_BYTES = 25 * 1024 * 1024 // 25 MB Whisper API limit

function getFfmpegPath(): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ffmpegPath = require('ffmpeg-static') as string | null
  if (!ffmpegPath) throw new Error('ffmpeg-static binary not found')
  return ffmpegPath
}

function extractAudioFromFile(inputPath: string, outputPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const ffmpeg = spawn(getFfmpegPath(), [
      '-i', inputPath,
      '-vn',              // no video
      '-ar', '16000',     // 16kHz sample rate (Whisper optimal)
      '-ac', '1',         // mono
      '-b:a', '64k',      // 64 kbps — keeps audio small
      '-f', 'mp3',
      '-y',               // overwrite output
      outputPath,
    ])

    const stderr: string[] = []
    ffmpeg.stderr.on('data', (d: Buffer) => stderr.push(d.toString()))
    ffmpeg.on('error', reject)
    ffmpeg.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-5).join('')}`))
      } else {
        resolve()
      }
    })
  })
}

async function transcribeWithWhisper(audioPath: string, apiKey: string): Promise<string> {
  const stat = await readFile(audioPath)
  if (stat.length > WHISPER_MAX_BYTES) {
    throw new Error(
      `Extracted audio is ${(stat.length / 1024 / 1024).toFixed(1)} MB — exceeds Whisper 25 MB limit. ` +
      'Please upload a shorter clip (typically < 3 hours at 64 kbps mono).'
    )
  }

  const client = new OpenAI({ apiKey })
  const { toFile } = await import('openai')
  const audioFile = await toFile(stat, path.basename(audioPath), { type: 'audio/mpeg' })

  const response = await client.audio.transcriptions.create({
    model: 'whisper-1',
    file: audioFile,
    response_format: 'text',
  })

  return typeof response === 'string' ? response : (response as { text: string }).text
}

export async function extractVideo(filePath: string): Promise<string> {
  if (!process.env.AGENTS_VIDEO_INGESTION_ENABLED || process.env.AGENTS_VIDEO_INGESTION_ENABLED !== 'true') {
    throw new Error('Video ingestion is disabled. Set AGENTS_VIDEO_INGESTION_ENABLED=true to enable.')
  }

  const openaiKey = process.env.OPENAI_API_KEY
  if (!openaiKey) {
    throw new Error('OPENAI_API_KEY is required for video transcription via Whisper.')
  }

  const tmpDir = path.join(process.cwd(), 'uploads', 'tmp')
  if (!existsSync(tmpDir)) await mkdir(tmpDir, { recursive: true })

  const audioPath = path.join(tmpDir, `${randomUUID()}.mp3`)

  try {
    await extractAudioFromFile(filePath, audioPath)
    const transcript = await transcribeWithWhisper(audioPath, openaiKey)
    return transcript
  } finally {
    // Always clean up the temp audio file
    await unlink(audioPath).catch(() => {})
  }
}

// For standalone audio files (mp3, wav, m4a, ogg) — skip ffmpeg, send directly
export async function extractAudio(filePath: string): Promise<string> {
  if (!process.env.AGENTS_VIDEO_INGESTION_ENABLED || process.env.AGENTS_VIDEO_INGESTION_ENABLED !== 'true') {
    throw new Error('Audio ingestion is disabled. Set AGENTS_VIDEO_INGESTION_ENABLED=true to enable.')
  }

  const openaiKey = process.env.OPENAI_API_KEY
  if (!openaiKey) {
    throw new Error('OPENAI_API_KEY is required for audio transcription via Whisper.')
  }

  const buffer = await readFile(filePath)

  if (buffer.length > WHISPER_MAX_BYTES) {
    // Re-encode to lower bitrate via ffmpeg to fit the limit
    const tmpDir = path.join(process.cwd(), 'uploads', 'tmp')
    if (!existsSync(tmpDir)) await mkdir(tmpDir, { recursive: true })
    const reEncodedPath = path.join(tmpDir, `${randomUUID()}.mp3`)
    try {
      await extractAudioFromFile(filePath, reEncodedPath)
      return extractAudio(reEncodedPath)
    } finally {
      await unlink(reEncodedPath).catch(() => {})
    }
  }

  const client = new OpenAI({ apiKey: openaiKey })
  const { toFile } = await import('openai')
  const ext = path.extname(filePath).slice(1) || 'mp3'
  const mimeMap: Record<string, string> = {
    mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4',
    ogg: 'audio/ogg', webm: 'audio/webm', flac: 'audio/flac',
  }
  const audioFile = await toFile(buffer, path.basename(filePath), { type: mimeMap[ext] ?? 'audio/mpeg' })

  const response = await client.audio.transcriptions.create({
    model: 'whisper-1',
    file: audioFile,
    response_format: 'text',
  })

  return typeof response === 'string' ? response : (response as { text: string }).text
}
