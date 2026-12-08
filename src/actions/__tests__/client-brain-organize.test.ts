const prismaMock = { clientAccount: { findUnique: jest.fn(), update: jest.fn() } }
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: prismaMock }))
jest.mock('@/lib/agents/auth', () => ({
  requireAdminOrManager: jest.fn().mockResolvedValue({ userId: 'u', role: 'ADMIN' }),
}))
jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }))

// The organizer runs on the Claude Code sidecar only; a paid API provider is never called.
const sidecar = jest.fn()
jest.mock('@/lib/agents/skills/sidecar', () => ({ runSidecarPrompt: (...a: unknown[]) => sidecar(...a) }))
const getProvider = jest.fn()
jest.mock('@/lib/agents/providers', () => ({ getProvider: (...a: unknown[]) => getProvider(...a) }))

import { organizeBrainFromText } from '@/actions/clients'

beforeEach(() => jest.clearAllMocks())

it('returns a distributed brain from the sidecar json, never an API provider', async () => {
  sidecar.mockResolvedValue('{"core":{"voiceTone":"Warm"},"extended":{},"unsorted":"misc"}')
  const res = await organizeBrainFromText('warm friendly plumber')
  if ('error' in res) throw new Error('expected success')
  expect(res.brain.core.voiceTone).toBe('Warm')
  expect(res.unsorted).toBe('misc')
  expect(sidecar).toHaveBeenCalledWith(expect.objectContaining({ skillName: 'organize-brain', prompt: expect.stringContaining('warm friendly plumber') }))
  expect(getProvider).not.toHaveBeenCalled()
})

it('returns the sidecar error (no API fallback) when the sidecar fails', async () => {
  sidecar.mockRejectedValue(new Error('Claude Code sidecar not configured'))
  const res = await organizeBrainFromText('some text')
  expect(res).toEqual({ error: 'Claude Code sidecar not configured' })
  expect(getProvider).not.toHaveBeenCalled()
})

it('errors on empty input without calling the LLM', async () => {
  const res = await organizeBrainFromText('   ')
  expect('error' in res).toBe(true)
  expect(sidecar).not.toHaveBeenCalled()
})

it('errors gracefully when the LLM returns unparseable output', async () => {
  sidecar.mockResolvedValue('sorry, no JSON here')
  const res = await organizeBrainFromText('some text')
  expect('error' in res).toBe(true)
})
