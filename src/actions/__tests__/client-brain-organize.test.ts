const prismaMock = { clientAccount: { findUnique: jest.fn(), update: jest.fn() } }
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: prismaMock }))
jest.mock('@/lib/agents/auth', () => ({
  requireAdminOrManager: jest.fn().mockResolvedValue({ userId: 'u', role: 'ADMIN' }),
}))
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }))

const chat = jest.fn()
jest.mock('@/lib/agents/system-defaults', () => ({
  getSystemDefaultLLM: jest.fn().mockResolvedValue({ provider: 'ANTHROPIC', model: 'm' }),
}))
jest.mock('@/lib/agents/providers', () => ({
  getProvider: jest.fn().mockResolvedValue({ chat: (...a: unknown[]) => chat(...a) }),
}))

import { organizeBrainFromText } from '@/actions/clients'

beforeEach(() => jest.clearAllMocks())

it('returns a distributed brain from the LLM json', async () => {
  chat.mockResolvedValue({ content: '{"core":{"voiceTone":"Warm"},"extended":{},"unsorted":"misc"}' })
  const res = await organizeBrainFromText('warm friendly plumber')
  if ('error' in res) throw new Error('expected success')
  expect(res.brain.core.voiceTone).toBe('Warm')
  expect(res.unsorted).toBe('misc')
})

it('errors on empty input without calling the LLM', async () => {
  const res = await organizeBrainFromText('   ')
  expect('error' in res).toBe(true)
  expect(chat).not.toHaveBeenCalled()
})

it('errors gracefully when the LLM returns unparseable output', async () => {
  chat.mockResolvedValue({ content: 'sorry, no JSON here' })
  const res = await organizeBrainFromText('some text')
  expect('error' in res).toBe(true)
})
