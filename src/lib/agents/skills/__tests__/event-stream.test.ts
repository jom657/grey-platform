/** @jest-environment node */
// A live page's stream, asked again at every ping whether its reader may still see it.
import { eventStreamResponse } from '../event-stream'
import { broadcastRunEvent } from '../run-broadcaster'

const PING_MS = 25_000
const decode = (v: Uint8Array | undefined) => new TextDecoder().decode(v)
const channels = () => (globalThis as { __runChannels?: Map<string, unknown> }).__runChannels!

async function open(stillAllowed?: () => Promise<boolean>) {
  const res = await eventStreamResponse({
    channel: 'c1',
    snapshot: async () => ({ type: 'snapshot', status: '', content: '' }),
    ...(stillAllowed ? { stillAllowed } : {}),
  })
  const reader = res.body!.getReader()
  await reader.read() // snapshot
  return reader
}

let error: jest.SpyInstance
beforeEach(() => {
  jest.useFakeTimers()
  error = jest.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  jest.useRealTimers()
  error.mockRestore()
})

it('stays open while the reader may still see it', async () => {
  const allowed = jest.fn(async () => true)
  const reader = await open(allowed)
  await jest.advanceTimersByTimeAsync(2 * PING_MS)
  expect(allowed).toHaveBeenCalledTimes(2)
  broadcastRunEvent('c1', { type: 'text', text: 'More' })
  expect(decode((await reader.read()).value)).toBe(': ping\n\n')
  expect(decode((await reader.read()).value)).toBe(': ping\n\n')
  expect(decode((await reader.read()).value)).toContain('More')
  await reader.cancel()
})

it.each([
  ['says no', async () => false],
  ['fails', async () => Promise.reject(new Error('database down'))],
  ['throws at once', () => { throw new Error('boom') }],
])('closes and lets go when the check %s', async (_case, check) => {
  const reader = await open(check as () => Promise<boolean>)
  await jest.advanceTimersByTimeAsync(PING_MS)
  expect(channels().has('c1')).toBe(false)
  expect(jest.getTimerCount()).toBe(0)
  await reader.read() // the ping that asked
  expect((await reader.read()).done).toBe(true)
})

it('never asks twice at the same time, and still closes on the slow answer', async () => {
  let answer!: (v: boolean) => void
  const allowed = jest.fn(() => new Promise<boolean>((r) => (answer = r)))
  const reader = await open(allowed)
  await jest.advanceTimersByTimeAsync(3 * PING_MS)
  expect(allowed).toHaveBeenCalledTimes(1)
  answer(true)
  await jest.advanceTimersByTimeAsync(PING_MS)
  expect(allowed).toHaveBeenCalledTimes(2)
  answer(false)
  await jest.advanceTimersByTimeAsync(0)
  expect(channels().has('c1')).toBe(false)
  await reader.cancel()
})

it('leaves a stream alone that the reader closed before the answer', async () => {
  let answer!: (v: boolean) => void
  const reader = await open(() => new Promise<boolean>((r) => (answer = r)))
  await jest.advanceTimersByTimeAsync(PING_MS)
  await reader.cancel()
  answer(false)
  await jest.advanceTimersByTimeAsync(0) // closing a closed stream would throw here
  expect(error).not.toHaveBeenCalled()
  expect(jest.getTimerCount()).toBe(0)
})

it('only pings when nothing is to be asked', async () => {
  const reader = await open()
  await jest.advanceTimersByTimeAsync(PING_MS)
  expect(decode((await reader.read()).value)).toBe(': ping\n\n')
  expect(channels().has('c1')).toBe(true)
  await reader.cancel()
})
