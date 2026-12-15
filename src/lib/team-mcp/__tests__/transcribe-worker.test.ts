/**
 * @jest-environment node
 */
import { existsSync } from 'fs'
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import path from 'path'

const events: string[] = []
const workers: { name: string; processor: (job: unknown) => Promise<void>; opts: unknown }[] = []
jest.mock('bullmq', () => ({
  Worker: class {
    constructor(name: string, processor: (job: unknown) => Promise<void>, opts: unknown) {
      events.push('worker')
      workers.push({ name, processor, opts })
    }
    on() {
      return this
    }
  },
}))
jest.mock('@/lib/agents/queue', () => ({ getWorkerRedisConnection: () => ({ worker: true }) }))
jest.mock('../transcribe-queue', () => ({ CLIENT_FILE_TRANSCRIBE_QUEUE: 'client-file-transcribe' }))
const runTranscribeJob = jest.fn(async () => {})
jest.mock('../transcribe-job', () => ({ runTranscribeJob: (...a: unknown[]) => runTranscribeJob(...(a as [])) }))
const releaseTranscriptClaims = jest.fn(async () => {
  events.push('release')
  return 0
})
jest.mock('../files', () => ({ releaseTranscriptClaims: () => releaseTranscriptClaims() }))

import { cleanOldTranscribeDirs, startTranscribeWorker } from '../transcribe-worker'

beforeEach(() => {
  events.length = 0
  workers.length = 0
  jest.clearAllMocks()
  jest.spyOn(console, 'error').mockImplementation(() => {})
  jest.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => jest.restoreAllMocks())

describe('startTranscribeWorker', () => {
  it('releases claims BEFORE the worker takes jobs, then runs one job at a time on the worker connection', async () => {
    await startTranscribeWorker()
    expect(events).toEqual(['release', 'worker'])
    expect(workers).toHaveLength(1)
    expect(workers[0].name).toBe('client-file-transcribe')
    expect(workers[0].opts).toEqual({ connection: { worker: true }, concurrency: 1 })
    await workers[0].processor({ data: { agencyId: 'A', fileId: 'f1' } })
    expect(runTranscribeJob).toHaveBeenCalledWith({ agencyId: 'A', fileId: 'f1' })
  })

  it('a failed release is logged and the worker starts anyway', async () => {
    releaseTranscriptClaims.mockImplementationOnce(async () => {
      events.push('release')
      throw new Error('db down')
    })
    await startTranscribeWorker()
    expect(events).toEqual(['release', 'worker'])
    expect((console.error as jest.Mock).mock.calls.flat().join(' ')).toContain('db down')
  })
})

describe('cleanOldTranscribeDirs', () => {
  let base: string
  beforeEach(async () => {
    base = await mkdtemp(path.join(tmpdir(), 'tx-clean-test-'))
  })
  afterEach(() => rm(base, { recursive: true, force: true }))

  it('deletes only transcribe-* directories older than 6 hours', async () => {
    const now = Date.now()
    const old = new Date(now - 7 * 3600_000)
    const mk = async (name: string, when: Date | null, file = false) => {
      const p = path.join(base, name)
      if (file) await writeFile(p, 'x')
      else await mkdir(p)
      if (when) await utimes(p, when, when)
      return p
    }
    const oldDir = await mk('transcribe-old1', old)
    const newDir = await mk('transcribe-new1', null)
    const otherOld = await mk('other-old', old)
    const prefixOnly = await mk('transcribeX-old', old)
    const oldFile = await mk('transcribe-file', old, true)

    expect(await cleanOldTranscribeDirs(base, now)).toBe(1)
    expect(existsSync(oldDir)).toBe(false)
    for (const p of [newDir, otherOld, prefixOnly, oldFile]) expect(existsSync(p)).toBe(true)
  })

  it('never throws (best effort): a missing base is 0', async () => {
    expect(await cleanOldTranscribeDirs(path.join(base, 'missing'))).toBe(0)
  })
})
