const create = jest.fn()
const findUnique = jest.fn()
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    aiUsageEvent: { create: (...a: unknown[]) => create(...a) },
    clientAccount: { findUnique: (...a: unknown[]) => findUnique(...a) },
  },
}))

import { parseResultUsage, createUsageAccumulator, addUsage, newTokens, recordAiUsage, type RunUsage } from '../usage'

const full = {
  type: 'result',
  usage: { input_tokens: 12, output_tokens: 800, cache_read_input_tokens: 90000, cache_creation_input_tokens: 4000 },
  total_cost_usd: 0.4123,
  num_turns: 9,
  duration_ms: 92000,
  modelUsage: {
    'claude-haiku-x': { inputTokens: 2, outputTokens: 100, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0.01 },
    'claude-opus-x': { inputTokens: 10, outputTokens: 700, cacheReadInputTokens: 90000, cacheCreationInputTokens: 4000, costUSD: 0.4 },
  },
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

describe('parseResultUsage branches', () => {
  const m = (i: number, o: number, cr: number, cw: number, c: number) => ({
    inputTokens: i, outputTokens: o, cacheReadInputTokens: cr, cacheCreationInputTokens: cw, costUSD: c,
  })
  it('since-last-result wins on a resumed frame with large cumulative figures', () => {
    const r = parseResultUsage(
      {
        type: 'result',
        total_cost_usd: 9,
        usage: { input_tokens: 5000, output_tokens: 5000 },
        modelUsage: { big: m(100000, 50000, 1, 1, 9) },
        model_usage_since_last_result: { small: m(3, 40, 10, 20, 0.02), helper: m(1, 2, 0, 0, 0.001) },
      },
      { resumed: true },
    )
    expect(r).toMatchObject({ inputTokens: 4, outputTokens: 42, cacheReadTokens: 10, cacheWriteTokens: 20, model: 'small' })
    expect(r?.costUsd).toBeCloseTo(0.021)
  })
  it('resumed with no per-result field: main-loop tokens, cost null', () => {
    const r = parseResultUsage(
      { type: 'result', total_cost_usd: 3, usage: { input_tokens: 7, output_tokens: 8 }, modelUsage: { x: m(900, 900, 0, 0, 3) } },
      { resumed: true },
    )
    expect(r).toMatchObject({ inputTokens: 7, outputTokens: 8, costUsd: null })
  })
  it('counts subagent tokens that only appear in modelUsage', () => {
    const r = parseResultUsage({
      type: 'result',
      total_cost_usd: 0.5,
      usage: { input_tokens: 1, output_tokens: 1 },
      modelUsage: { main: m(1, 1, 0, 0, 0.1), sub: m(500, 600, 0, 0, 0.4) },
    })
    expect(r).toMatchObject({ inputTokens: 501, outputTokens: 601, costUsd: 0.5, model: 'sub' })
  })
  it('costUsd is null when no model has a cost', () => {
    const r = parseResultUsage({ type: 'result', model_usage_since_last_result: { a: { inputTokens: 1 } } })
    expect(r?.costUsd).toBeNull()
  })
})

describe('createUsageAccumulator', () => {
  const asst = (id: string, i: number, o: number) => ({
    type: 'assistant',
    message: { id, usage: { input_tokens: i, output_tokens: o, cache_read_input_tokens: 5, cache_creation_input_tokens: 2 } },
  })
  it('is null with no frames', () => {
    expect(createUsageAccumulator().total()).toBeNull()
  })
  it('estimates a killed run from assistant frames, deduped by message id, cost null', () => {
    const acc = createUsageAccumulator()
    acc.add(asst('m1', 10, 1))
    acc.add(asst('m1', 10, 50))
    acc.add(asst('m2', 20, 30))
    acc.add({ type: 'user' })
    expect(acc.total()).toMatchObject({
      inputTokens: 30, outputTokens: 80, cacheReadTokens: 10, cacheWriteTokens: 4, costUsd: null,
    })
  })
  it('a result frame wins over the estimate and results add up', () => {
    const acc = createUsageAccumulator()
    acc.add(asst('m1', 999, 999))
    acc.add(full)
    acc.add(full)
    expect(acc.total()).toMatchObject({ inputTokens: 24, outputTokens: 1600 })
  })
  it('passes resumed through to the parser', () => {
    const acc = createUsageAccumulator({ resumed: true })
    acc.add({ type: 'result', total_cost_usd: 4, usage: { input_tokens: 1, output_tokens: 2 } })
    expect(acc.total()).toMatchObject({ inputTokens: 1, costUsd: null })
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
