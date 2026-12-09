import { addWithTimeout, QueueAddTimeoutError } from '../queue-add'

type FakeQueue = { name: string; add: jest.Mock }

function fakeQueue(add: jest.Mock): FakeQueue {
  return { name: 'fake-queue', add }
}

describe('addWithTimeout', () => {
  afterEach(() => jest.useRealTimers())

  it('rejects after ms when add never settles (Redis reconnecting)', async () => {
    jest.useFakeTimers()
    const q = fakeQueue(jest.fn(() => new Promise(() => {})))
    const p = addWithTimeout(q as never, 'run', { id: 1 }, { jobId: 'j1' }, 4000)
    const settled = jest.fn()
    p.catch(settled)
    await jest.advanceTimersByTimeAsync(3999)
    expect(settled).not.toHaveBeenCalled()
    await jest.advanceTimersByTimeAsync(1)
    await expect(p).rejects.toBeInstanceOf(QueueAddTimeoutError)
    await expect(p).rejects.toThrow('fake-queue: enqueue timed out after 4000 ms (Redis unavailable)')
    expect(q.add).toHaveBeenCalledWith('run', { id: 1 }, { jobId: 'j1' })
    expect(jest.getTimerCount()).toBe(0)
  })

  it('passes the job through when add resolves, and clears its timer', async () => {
    jest.useFakeTimers()
    const job = { id: 'j2' }
    const q = fakeQueue(jest.fn().mockResolvedValue(job))
    await expect(addWithTimeout(q as never, 'run', { id: 2 })).resolves.toBe(job)
    expect(jest.getTimerCount()).toBe(0)
  })

  it('passes an add rejection through unchanged, and clears its timer', async () => {
    jest.useFakeTimers()
    const q = fakeQueue(jest.fn().mockRejectedValue(new Error('Connection is closed.')))
    await expect(addWithTimeout(q as never, 'run', {})).rejects.toThrow('Connection is closed.')
    expect(jest.getTimerCount()).toBe(0)
  })

  it('defaults to a 4 s timeout', async () => {
    jest.useFakeTimers()
    const q = fakeQueue(jest.fn(() => new Promise(() => {})))
    const p = addWithTimeout(q as never, 'run', {})
    p.catch(() => {})
    await jest.advanceTimersByTimeAsync(4000)
    await expect(p).rejects.toThrow('after 4000 ms')
  })
})
