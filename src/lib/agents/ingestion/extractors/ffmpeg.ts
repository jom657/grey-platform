import { spawn, type ChildProcess } from 'child_process'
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

/** Optional limits for one ffmpeg run. Without `timeoutMs` the run has no time limit (the old behaviour). */
export type FfmpegRunOptions = { timeoutMs?: number }

/**
 * Kills `ffmpeg` and calls `onTimeout` with a short error once `timeoutMs` passes. Returns a function
 * that stops the timer and reports whether the run already timed out (its close is then ignored).
 */
function limitRun(ffmpeg: ChildProcess, timeoutMs: number | undefined, onTimeout: (e: Error) => void): () => boolean {
  if (!timeoutMs || timeoutMs <= 0) return () => false
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    ffmpeg.kill('SIGKILL')
    onTimeout(new Error(`ffmpeg took too long (over ${Math.round(timeoutMs / 60_000)} minutes)`))
  }, timeoutMs)
  timer.unref?.()
  return () => {
    clearTimeout(timer)
    return timedOut
  }
}

// Downmix any audio/video file to a small 16 kHz mono mp3 (Whisper-optimal).
export function extractAudioToMp3(inputPath: string, outputPath: string, opts: FfmpegRunOptions = {}): Promise<void> {
  return new Promise((resolve, reject) => {
    const ffmpeg = spawn(getFfmpegPath(), [
      '-i', inputPath,
      '-vn', '-ar', '16000', '-ac', '1', '-b:a', '64k', '-f', 'mp3', '-y',
      outputPath,
    ])
    const done = limitRun(ffmpeg, opts.timeoutMs, reject)
    const stderr: string[] = []
    ffmpeg.stderr.on('data', (d: Buffer) => stderr.push(d.toString()))
    ffmpeg.on('error', (e) => {
      done()
      reject(e)
    })
    ffmpeg.on('close', (code) => {
      if (done()) return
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
 * and returns their paths in order. A failed run (or one past `opts.timeoutMs`, which is killed)
 * rejects with a short message; ffmpeg's stderr goes only to the server log.
 */
export function splitAudio(inputMp3: string, outDir: string, prefix: string, opts: FfmpegRunOptions = {}): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const ffmpeg = spawn(getFfmpegPath(), segmentArgs(inputMp3, path.join(outDir, `${prefix}_%03d.mp3`)), {
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    const done = limitRun(ffmpeg, opts.timeoutMs, reject)
    let stderr = ''
    ffmpeg.stderr?.on('data', (d: Buffer) => {
      stderr = (stderr + d.toString()).slice(-STDERR_LOG_CHARS)
    })
    ffmpeg.on('error', (e) => {
      done()
      reject(e)
    })
    ffmpeg.on('close', (code) => {
      if (done()) return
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
