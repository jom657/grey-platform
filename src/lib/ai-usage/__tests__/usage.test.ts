const create = jest.fn()
const findUnique = jest.fn()
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    aiUsageEvent: { create: (...a: unknown[]) => create(...a) },
    clientAccount: { findUnique: (...a: unknown[]) => findUnique(...a) },
  },
}))

import { parseResultUsage, addUsage, newTokens, recordAiUsage, type RunUsage } from '../usage'

const full = {
  type: 'result',
  usage: { input_tokens: 12, output_tokens: 800, cache_read_input_tokens: 90000, cache_creation_input_tokens: 4000 },
  total_cost_usd: 0.4123,
  num_turns: 9,
  duration_ms: 92000,
  modelUsage: { 'claude-haiku-x': { costUSD: 0.01 }, 'claude-opus-x': { costUSD: 0.4 } },
}
const parsed: RunUsage = {
  inputTokens: 12, outputTokens: 800, cacheReadTokens: 90000, cacheWriteTokens: 4000,
  costUsd: 0.4123, numTurns: 9, durationMs: 92000, model: 'claude-opus-x',
}

beforeEach(() => {
  create.mockReset().mockResolvedValue({})
  findUnique.mockReset()
})

describe('parseResultUsage', () => {
  it('reads a full result frame', () => {
    expect(parseResultUsage(full)).toEqual(parsed)
  })
  it('returns null for other frames', () => {
    expect(parseResultUsage({ type: 'assistant' })).toBeNull()
    expect(parseResultUsage(null)).toBeNull()
    expect(parseResultUsage('x')).toBeNull()
  })
  it('zeros bad numbers and nulls missing fields', () => {
    expect(parseResultUsage({ type: 'result', usage: { input_tokens: 'a' } })).toEqual({
      inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0,
      costUsd: null, numTurns: null, durationMs: null, model: null,
    })
  })
})

describe('parseResultUsage edge cases', () => {
  it('rounds fractional and clamps negative token values', () => {
    const r = parseResultUsage({
      type: 'result',
      usage: { input_tokens: 12.6, output_tokens: -5, cache_read_input_tokens: 3.2, cache_creation_input_tokens: Infinity },
    })
    expect(r).toMatchObject({ inputTokens: 13, outputTokens: 0, cacheReadTokens: 3, cacheWriteTokens: 0 })
  })
  it('still picks a model when an entry has no costUSD', () => {
    const r = parseResultUsage({ type: 'result', modelUsage: { 'a': {}, 'b': { costUSD: 0.2 } } })
    expect(r?.model).toBe('b')
    expect(parseResultUsage({ type: 'result', modelUsage: { only: {} } })?.model).toBe('only')
  })
})

describe('addUsage', () => {
  it('returns b when a is null', () => {
    expect(addUsage(null, parsed)).toEqual(parsed)
  })
  it('sums two frames', () => {
    const s = addUsage(parsed, { ...parsed, model: null, costUsd: 0.1, numTurns: 1, durationMs: 1000 })
    expect(s.inputTokens).toBe(24)
    expect(s.outputTokens).toBe(1600)
    expect(s.cacheReadTokens).toBe(180000)
    expect(s.cacheWriteTokens).toBe(8000)
    expect(s.numTurns).toBe(10)
    expect(s.durationMs).toBe(93000)
    expect(s.costUsd).toBeCloseTo(0.5123)
    expect(s.model).toBe('claude-opus-x')
  })
  it('treats a null cost as nothing', () => {
    expect(addUsage({ ...parsed, costUsd: null }, { ...parsed, costUsd: 0.2 }).costUsd).toBe(0.2)
  })
})

describe('newTokens', () => {
  it('adds input, output and cache writes', () => {
    expect(newTokens({ inputTokens: 12, outputTokens: 800, cacheWriteTokens: 4000 })).toBe(4812)
  })
})

describe('recordAiUsage', () => {
  it('writes one row with the context and usage', async () => {
    const now = new Date('2026-12-10T00:00:00Z')
    await recordAiUsage({ source: 'agent-chat', agencyId: 'ag1', clientAccountId: 'c1', agentKey: 'seo', chatMessageId: 'm1' }, parsed, now)
    expect(create).toHaveBeenCalledTimes(1)
    expect(create.mock.calls[0][0].data).toMatchObject({
      source: 'agent-chat', agencyId: 'ag1', clientAccountId: 'c1', agentKey: 'seo', chatMessageId: 'm1',
      inputTokens: 12, outputTokens: 800, cacheReadTokens: 90000, cacheWriteTokens: 4000,
      costUsd: 0.4123, numTurns: 9, durationMs: 92000, model: 'claude-opus-x', createdAt: now,
    })
    expect(findUnique).not.toHaveBeenCalled()
  })
  it("looks up the client's agency when only the client is given", async () => {
    findUnique.mockResolvedValue({ agencyId: 'ag2' })
    await recordAiUsage({ source: 'brain-fill', clientAccountId: 'c9' }, parsed)
    expect(findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'c9' } }))
    expect(create.mock.calls[0][0].data.agencyId).toBe('ag2')
  })
  it('never throws and logs when the agency lookup fails', async () => {
    findUnique.mockRejectedValue(new Error('lookup down'))
    const err = jest.spyOn(console, 'error').mockImplementation(() => {})
    await expect(recordAiUsage({ source: 'x', clientAccountId: 'c1' }, parsed)).resolves.toBeUndefined()
    expect(err).toHaveBeenCalledWith(expect.stringContaining('[ai-usage] not saved:'), expect.anything())
    expect(create).not.toHaveBeenCalled()
    err.mockRestore()
  })
  it('never throws and logs when the write fails', async () => {
    create.mockRejectedValue(new Error('db down'))
    const err = jest.spyOn(console, 'error').mockImplementation(() => {})
    await expect(recordAiUsage({ source: 'x' }, parsed)).resolves.toBeUndefined()
    expect(err).toHaveBeenCalledWith(expect.stringContaining('[ai-usage] not saved:'), expect.anything())
    err.mockRestore()
  })
})
