/**
 * @jest-environment node
 */
const queueOpts: unknown[] = []
const add = jest.fn()
jest.mock('bullmq', () => ({
  Queue: class {
    name: string
    constructor(name: string, opts: unknown) {
      this.name = name
      queueOpts.push([name, opts])
    }
    add(...a: unknown[]) {
      return add(...a)
    }
  },
  Worker: class {
    constructor(name: string, processor: (job: unknown) => Promise<void>, opts: unknown) {
      workers.push({ name, processor, opts })
    }
    on() {
      return this
    }
  },
}))
const workers: { name: string; processor: (job: unknown) => Promise<void>; opts: unknown }[] = []
jest.mock('@/lib/agents/queue', () => ({ getRedisConnection: () => ({ fake: true }), getWorkerRedisConnection: () => ({ worker: true }) }))
const runTranscribeJob = jest.fn(async () => {})
jest.mock('../transcribe-job', () => ({ runTranscribeJob: (...a: unknown[]) => runTranscribeJob(...(a as [])) }))
const failStaleTranscripts = jest.fn(async () => 0)
jest.mock('../files', () => ({ failStaleTranscripts: () => failStaleTranscripts() }))
const updates: [string, unknown][] = []
jest.mock('@/lib/tenant/db', () => ({
  tenantDb: (agencyId: string) => ({
    clientFile: {
      updateMany: async (args: unknown) => {
        updates.push([agencyId, args])
        return { count: 1 }
      },
    },
  }),
}))

import { CLIENT_FILE_TRANSCRIBE_QUEUE, TRANSCRIPT_QUEUE_FAILED, queueTranscript, startTranscribeWorker } from '../transcribe-queue'

beforeEach(() => {
  add.mockReset()
  updates.length = 0
  jest.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => jest.restoreAllMocks())

describe('queueTranscript', () => {
  it('marks the file QUEUED through the agency and adds one job (attempts 1)', async () => {
    add.mockResolvedValue({ id: 'j1' })
    expect(await queueTranscript('A', 'f1')).toEqual({ ok: true })
    expect(updates).toEqual([['A', { where: { id: 'f1' }, data: { transcriptStatus: 'QUEUED', transcriptError: null } }]])
    expect(add).toHaveBeenCalledWith('transcribe', { agencyId: 'A', fileId: 'f1' })
    expect(queueOpts[0]).toEqual([CLIENT_FILE_TRANSCRIBE_QUEUE, expect.objectContaining({ defaultJobOptions: expect.objectContaining({ attempts: 1 }) })])
    expect(CLIENT_FILE_TRANSCRIBE_QUEUE).toBe('client-file-transcribe')
  })

  it('marks it FAILED with the public text when the add fails', async () => {
    add.mockRejectedValue(new Error('redis down'))
    expect(await queueTranscript('A', 'f1')).toEqual({ ok: false, error: TRANSCRIPT_QUEUE_FAILED })
    expect(TRANSCRIPT_QUEUE_FAILED).toBe("Transcription couldn't be queued. Try again.")
    expect(updates[1]).toEqual(['A', { where: { id: 'f1' }, data: { transcriptStatus: 'FAILED', transcriptError: TRANSCRIPT_QUEUE_FAILED } }])
  })
})

describe('startTranscribeWorker', () => {
  it('runs one job at a time on the worker connection, sweeps stale claims and hands each job to runTranscribeJob', async () => {
    startTranscribeWorker()
    expect(workers).toHaveLength(1)
    expect(workers[0].name).toBe('client-file-transcribe')
    expect(workers[0].opts).toEqual({ connection: { worker: true }, concurrency: 1 })
    await workers[0].processor({ data: { agencyId: 'A', fileId: 'f1' } })
    expect(runTranscribeJob).toHaveBeenCalledWith({ agencyId: 'A', fileId: 'f1' })
    expect(failStaleTranscripts).toHaveBeenCalledTimes(1)
  })
})
