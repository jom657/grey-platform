import { chunkText, countTokens } from '@/lib/agents/ingestion/chunker'

describe('chunkText', () => {
  it('returns empty array for empty string', () => {
    expect(chunkText('')).toEqual([])
  })

  it('returns a single chunk for short text', () => {
    const chunks = chunkText('Hello world, this is a test.', 512)
    expect(chunks).toHaveLength(1)
    expect(chunks[0].index).toBe(0)
    expect(chunks[0].content).toContain('Hello')
  })

  it('splits long text into multiple chunks', () => {
    const word = 'hello '
    const longText = word.repeat(600)
    const chunks = chunkText(longText, 100, 10)
    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks) {
      expect(chunk.tokenCount).toBeLessThanOrEqual(100)
    }
  })

  it('assigns sequential indices', () => {
    const longText = 'word '.repeat(600)
    const chunks = chunkText(longText, 100, 10)
    chunks.forEach((c, i) => expect(c.index).toBe(i))
  })

  it('each chunk has non-zero tokenCount', () => {
    const chunks = chunkText('This is some content. '.repeat(50), 50, 5)
    for (const chunk of chunks) {
      expect(chunk.tokenCount).toBeGreaterThan(0)
    }
  })
})

describe('countTokens', () => {
  it('returns 0 for empty string', () => {
    expect(countTokens('')).toBe(0)
  })

  it('returns a positive number for non-empty string', () => {
    expect(countTokens('hello world')).toBeGreaterThan(0)
  })
})
