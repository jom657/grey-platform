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
}))
jest.mock('@/lib/agents/queue', () => ({ getRedisConnection: () => ({ fake: true }), getWorkerRedisConnection: () => ({ worker: true }) }))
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

import { CLIENT_FILE_TRANSCRIBE_QUEUE, TRANSCRIPT_QUEUE_FAILED, queueTranscript } from '../transcribe-queue'

beforeEach(() => {
  add.mockReset()
  updates.length = 0
  jest.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => jest.restoreAllMocks())

it('the queue module makes no Worker (the worker lives in transcribe-worker.ts)', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const text = require('fs').readFileSync(require('path').join(__dirname, '..', 'transcribe-queue.ts'), 'utf8') as string
  expect(text).not.toMatch(/new Worker/)
})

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
