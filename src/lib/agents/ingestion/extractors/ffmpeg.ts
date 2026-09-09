import { spawn } from 'child_process'

export function getFfmpegPath(): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ffmpegPath = require('ffmpeg-static') as string | null
  if (!ffmpegPath) throw new Error('ffmpeg-static binary not found')
  return ffmpegPath
}

// Downmix any audio/video file to a small 16 kHz mono mp3 (Whisper-optimal).
export function extractAudioToMp3(inputPath: string, outputPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const ffmpeg = spawn(getFfmpegPath(), [
      '-i', inputPath,
      '-vn', '-ar', '16000', '-ac', '1', '-b:a', '64k', '-f', 'mp3', '-y',
      outputPath,
    ])
    const stderr: string[] = []
    ffmpeg.stderr.on('data', (d: Buffer) => stderr.push(d.toString()))
    ffmpeg.on('error', reject)
    ffmpeg.on('close', (code) => {
      if (code !== 0) reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-5).join('')}`))
      else resolve()
    })
  })
}
