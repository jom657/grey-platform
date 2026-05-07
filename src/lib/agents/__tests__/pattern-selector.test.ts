import { parseSelectorResponse } from '@/lib/agents/client-updates/pattern-selector'

describe('parseSelectorResponse', () => {
  it('parses a JSON map of taskId → skillIds', () => {
    const raw = '{"task1": ["sk1", "sk2"], "task2": []}'
    const result = parseSelectorResponse(raw, ['task1', 'task2'], ['sk1', 'sk2', 'sk3'])
    expect(result).toEqual({ task1: ['sk1', 'sk2'], task2: [] })
  })

  it('strips markdown code fences', () => {
    const raw = '```json\n{"t1": ["sk1"]}\n```'
    const result = parseSelectorResponse(raw, ['t1'], ['sk1'])
    expect(result).toEqual({ t1: ['sk1'] })
  })

  it('filters out unknown skill IDs', () => {
    const raw = '{"task1": ["sk1", "unknown"]}'
    const result = parseSelectorResponse(raw, ['task1'], ['sk1', 'sk2'])
    expect(result).toEqual({ task1: ['sk1'] })
  })

  it('omits unknown task IDs from output', () => {
    const raw = '{"task1": ["sk1"], "ghost": ["sk1"]}'
    const result = parseSelectorResponse(raw, ['task1'], ['sk1'])
    expect(result).toEqual({ task1: ['sk1'] })
  })

  it('returns empty arrays for all known task IDs on malformed JSON', () => {
    expect(parseSelectorResponse('nope', ['t1'], ['sk1'])).toEqual({ t1: [] })
  })

  it('coerces non-array values to empty arrays', () => {
    const raw = '{"t1": "not-an-array"}'
    const result = parseSelectorResponse(raw, ['t1'], ['sk1'])
    expect(result).toEqual({ t1: [] })
  })
})
