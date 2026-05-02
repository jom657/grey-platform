import {
  parseCategorizerResponse,
  applyCategoryDefaults,
} from '@/lib/agents/client-updates/column-categorizer'

describe('parseCategorizerResponse', () => {
  it('parses a valid JSON response into a column→category map', () => {
    const raw = '{"To Do": "skip", "In Progress": "ongoing", "Done": "completed"}'
    const result = parseCategorizerResponse(raw, ['To Do', 'In Progress', 'Done'])
    expect(result).toEqual({ 'To Do': 'skip', 'In Progress': 'ongoing', Done: 'completed' })
  })

  it('strips markdown code fences from the LLM output', () => {
    const raw = '```json\n{"Done": "completed"}\n```'
    const result = parseCategorizerResponse(raw, ['Done'])
    expect(result).toEqual({ Done: 'completed' })
  })

  it('rejects unknown category values and defaults them to skip', () => {
    const raw = '{"Done": "shipped"}'
    const result = parseCategorizerResponse(raw, ['Done'])
    expect(result).toEqual({ Done: 'skip' })
  })

  it('returns null on completely malformed JSON', () => {
    expect(parseCategorizerResponse('not json', ['Done'])).toBeNull()
  })

  it('omits columns that are not in knownColumns even if present in response', () => {
    const raw = '{"Done": "completed", "Ghost": "ongoing"}'
    const result = parseCategorizerResponse(raw, ['Done'])
    expect(result).toEqual({ Done: 'completed' })
  })
})

describe('applyCategoryDefaults', () => {
  it('fills missing columns with skip', () => {
    const partial = { Done: 'completed' as const }
    const result = applyCategoryDefaults(partial, ['Done', 'To Do', 'In Progress'])
    expect(result).toEqual({ Done: 'completed', 'To Do': 'skip', 'In Progress': 'skip' })
  })

  it('returns ongoing for all columns when input is null (full LLM failure)', () => {
    const result = applyCategoryDefaults(null, ['Done', 'In Progress'])
    expect(result).toEqual({ Done: 'ongoing', 'In Progress': 'ongoing' })
  })

  it('preserves provided categories unchanged', () => {
    const partial = { Done: 'completed' as const, Blocked: 'issue' as const }
    const result = applyCategoryDefaults(partial, ['Done', 'Blocked'])
    expect(result).toEqual({ Done: 'completed', Blocked: 'issue' })
  })
})
