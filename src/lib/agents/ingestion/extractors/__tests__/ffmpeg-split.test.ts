/**
 * @jest-environment node
 */
import { EventEmitter } from 'events'
import { mkdtemp, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import path from 'path'

type Fake = { args: string[]; code: number; stderr: string; make: string[]; hang?: boolean; killed?: string }
const runs: Fake[] = []
let next: Omit<Fake, 'args'> = { code: 0, stderr: '', make: [] }

jest.mock('ffmpeg-static', () => '/fake/ffmpeg')
jest.mock('child_process', () => ({
  spawn: (_bin: string, args: string[]) => {
    const run = { ...next, args }
    runs.push(run)
    const proc = new EventEmitter() as EventEmitter & { stderr: EventEmitter; kill: (sig?: string) => boolean }
    proc.stderr = new EventEmitter()
    proc.kill = (sig?: string) => {
      run.killed = sig ?? 'SIGTERM'
      setImmediate(() => proc.emit('close', null, run.killed))
      return true
    }
    // A hanging run never closes by itself: only kill() ends it.
    if (run.hang) return proc
    setImmediate(async () => {
      for (const f of run.make) await writeFile(f, 'x')
      if (run.stderr) proc.stderr.emit('data', Buffer.from(run.stderr))
      proc.emit('close', run.code)
    })
    return proc
  },
}))

import { SEGMENT_SECONDS, extractAudioToMp3, segmentArgs, splitAudio } from '../ffmpeg'

let dir: string
beforeEach(async () => {
  runs.length = 0
  dir = await mkdtemp(path.join(tmpdir(), 'ffsplit-test-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
  jest.restoreAllMocks()
})

describe('segmentArgs', () => {
  it('cuts into 20-minute pieces by stream copy', () => {
    expect(SEGMENT_SECONDS).toBe(1200)
    expect(segmentArgs('a.mp3', 'o_%03d.mp3')).toEqual(['-i', 'a.mp3', '-f', 'segment', '-segment_time', '1200', '-c', 'copy', 'o_%03d.mp3'])
  })
})

describe('splitAudio', () => {
  it('runs ffmpeg with the segment args and returns its pieces sorted by name', async () => {
    next = { code: 0, stderr: '', make: ['p_002.mp3', 'p_000.mp3', 'p_001.mp3', 'other.mp3'].map((n) => path.join(dir, n)) }
    const input = path.join(dir, 'audio.mp3')
    const pieces = await splitAudio(input, dir, 'p')
    expect(runs[0].args).toEqual(segmentArgs(input, path.join(dir, 'p_%03d.mp3')))
    expect(pieces).toEqual(['p_000.mp3', 'p_001.mp3', 'p_002.mp3'].map((n) => path.join(dir, n)))
  })

  it('rejects with a short message on a non-zero exit; stderr goes to the log, cut to 2,000 characters', async () => {
    const err = jest.spyOn(console, 'error').mockImplementation(() => {})
    next = { code: 1, stderr: 'E'.repeat(5000), make: [] }
    const p = splitAudio(path.join(dir, 'audio.mp3'), dir, 'p')
    await expect(p).rejects.toThrow('ffmpeg could not split the audio (exit 1)')
    await p.catch((e: Error) => expect(e.message).not.toContain('EEE'))
    const logged = err.mock.calls.flat().join(' ')
    expect(logged).toContain('E'.repeat(2000))
    expect(logged).not.toContain('E'.repeat(2001))
  })
})

describe('time limit', () => {
  it('splitAudio kills ffmpeg and rejects with a short message when it runs past the limit', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {})
    next = { code: 0, stderr: '', make: [], hang: true }
    await expect(splitAudio(path.join(dir, 'audio.mp3'), dir, 'p', { timeoutMs: 20 })).rejects.toThrow('ffmpeg took too long')
    expect(runs[0].killed).toBe('SIGKILL')
  })

  it('extractAudioToMp3 kills ffmpeg and rejects with a short message when it runs past the limit', async () => {
    next = { code: 0, stderr: '', make: [], hang: true }
    await expect(extractAudioToMp3('in', 'out.mp3', { timeoutMs: 20 })).rejects.toThrow('ffmpeg took too long')
    expect(runs[0].killed).toBe('SIGKILL')
  })

  it('without a limit (existing callers) a finished run is unchanged and nothing is killed', async () => {
    next = { code: 0, stderr: '', make: [] }
    await expect(extractAudioToMp3('in', 'out.mp3')).resolves.toBeUndefined()
    next = { code: 0, stderr: '', make: [path.join(dir, 'p_000.mp3')] }
    await expect(splitAudio(path.join(dir, 'audio.mp3'), dir, 'p', { timeoutMs: 60_000 })).resolves.toEqual([path.join(dir, 'p_000.mp3')])
    expect(runs.every((r) => !r.killed)).toBe(true)
  })
})
