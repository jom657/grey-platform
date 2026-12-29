/** @jest-environment node */
// The agent runs list, refreshed every 3 s: for an ADMIN or MANAGER, asked again at every refresh.
const auth = jest.fn()
jest.mock('@/lib/auth', () => ({ auth: () => auth() }))
const findUser = jest.fn()
const findRuns = jest.fn()
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: { user: { findUnique: (a: unknown) => findUser(a) }, skillRun: { findMany: () => findRuns() } },
}))

import { GET } from '../route'

const REFRESH_MS = 3000
const get = (signal?: AbortSignal) => GET(new Request('http://x', { signal }))
const open = async (signal?: AbortSignal) => (await get(signal)).body!.getReader()
const text = (v: Uint8Array | undefined) => new TextDecoder().decode(v)

beforeEach(() => {
  jest.useFakeTimers()
  jest.clearAllMocks()
  auth.mockResolvedValue({ user: { id: 'u1' } })
  findUser.mockResolvedValue({ role: 'MANAGER', isActive: true })
  findRuns.mockResolvedValue([{ id: 'r1' }])
})
afterEach(() => jest.useRealTimers())

it.each([
  ['nobody signed in', null, { role: 'ADMIN', isActive: true }],
  ['a member', { user: { id: 'u1' } }, { role: 'MEMBER', isActive: true }],
  ['a switched-off admin', { user: { id: 'u1' } }, { role: 'ADMIN', isActive: false }],
])('403s for %s, reading no runs', async (_who, session, user) => {
  auth.mockResolvedValue(session)
  findUser.mockResolvedValue(user)
  expect((await get()).status).toBe(403)
  expect(findRuns).not.toHaveBeenCalled()
})

it('sends the runs at once and again at every refresh', async () => {
  const reader = await open()
  expect(text((await reader.read()).value)).toBe('data: {"type":"snapshot","runs":[{"id":"r1"}]}\n\n')
  findRuns.mockResolvedValue([{ id: 'r2' }])
  await jest.advanceTimersByTimeAsync(REFRESH_MS)
  expect(text((await reader.read()).value)).toContain('r2')
  await reader.cancel()
})

it.each([
  ['switched off', async () => ({ role: 'MANAGER', isActive: false })],
  ['made a member', async () => ({ role: 'MEMBER', isActive: true })],
  ['deleted', async () => null],
  ['not checked, the database being down', async () => Promise.reject(new Error('down'))],
])('closes at the next refresh when the viewer is %s, sending no more runs', async (_case, user) => {
  const reader = await open()
  await reader.read()
  findUser.mockImplementation(user)
  findRuns.mockClear()
  await jest.advanceTimersByTimeAsync(REFRESH_MS)
  expect((await reader.read()).done).toBe(true)
  expect(findRuns).not.toHaveBeenCalled()
  expect(jest.getTimerCount()).toBe(0)
})

it('stops its timer when the viewer leaves', async () => {
  const reader = await open()
  await reader.read()
  await reader.cancel()
  expect(jest.getTimerCount()).toBe(0)
})

it('starts no timer when the viewer leaves before the first runs are read', async () => {
  let answer!: (v: unknown[]) => void
  findRuns.mockReturnValue(new Promise((r) => (answer = r)))
  const reader = await open()
  await reader.cancel()
  answer([])
  await jest.advanceTimersByTimeAsync(0)
  expect(jest.getTimerCount()).toBe(0)
})

// Next.js never cancels the body of a response whose reader was gone before it was sent.
it.each([['left before it was ready', true], ['leaves while it is open', false]])('stops when the viewer %s', async (_case, before) => {
  const left = new AbortController()
  if (before) left.abort()
  const reader = await open(left.signal)
  await jest.advanceTimersByTimeAsync(0)
  left.abort()
  expect(jest.getTimerCount()).toBe(0)
  await jest.advanceTimersByTimeAsync(2 * REFRESH_MS)
  expect(findRuns.mock.calls.length).toBeLessThanOrEqual(1)
  await reader.cancel()
})

it('leaves nothing behind when the first read fails', async () => {
  findRuns.mockRejectedValue(new Error('down'))
  const left = new AbortController()
  const uncaught = jest.fn()
  left.signal.addEventListener = ((_type: string, end: () => void) => {
    left.signal.onabort = () => { try { end() } catch (e) { uncaught(e) } }
  }) as typeof left.signal.addEventListener
  const req = { signal: left.signal } as Request
  await expect((await GET(req)).body!.getReader().read()).rejects.toThrow('down')
  left.abort()
  expect(uncaught).not.toHaveBeenCalled()
  expect(jest.getTimerCount()).toBe(0)
})
