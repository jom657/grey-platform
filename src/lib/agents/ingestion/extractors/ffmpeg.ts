import { spawn } from 'child_process'
import { readdir } from 'fs/promises'
import path from 'path'

/** Length of one transcription piece: 20 minutes (at 64 kbps about 9.6 MB, under Whisper's 25 MB). */
export const SEGMENT_SECONDS = 1200
const STDERR_LOG_CHARS = 2000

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

/** ffmpeg arguments that cut an mp3 into SEGMENT_SECONDS pieces by stream copy (no re-encode). */
export function segmentArgs(inputMp3: string, pattern: string): string[] {
  return ['-i', inputMp3, '-f', 'segment', '-segment_time', String(SEGMENT_SECONDS), '-c', 'copy', pattern]
}

/**
 * Cuts an mp3 into SEGMENT_SECONDS pieces named <prefix>_000.mp3, <prefix>_001.mp3 ... in `outDir`
 * and returns their paths in order. A failed run rejects with a short message; ffmpeg's stderr goes
 * only to the server log.
 */
export function splitAudio(inputMp3: string, outDir: string, prefix: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const ffmpeg = spawn(getFfmpegPath(), segmentArgs(inputMp3, path.join(outDir, `${prefix}_%03d.mp3`)), {
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    let stderr = ''
    ffmpeg.stderr?.on('data', (d: Buffer) => {
      stderr = (stderr + d.toString()).slice(-STDERR_LOG_CHARS)
    })
    ffmpeg.on('error', reject)
    ffmpeg.on('close', (code) => {
      if (code !== 0) {
        console.error(`[ffmpeg] split exited ${code}:`, stderr.slice(-STDERR_LOG_CHARS))
        reject(new Error(`ffmpeg could not split the audio (exit ${code})`))
        return
      }
      const piece = new RegExp(`^${prefix.replace(/[^A-Za-z0-9_-]/g, '\\$&')}_\\d{3,}\\.mp3$`)
      readdir(outDir)
        .then((names) => resolve(names.filter((n) => piece.test(n)).sort().map((n) => path.join(outDir, n))))
        .catch(reject)
    })
  })
}
