import { parseAssemblyResponse } from '@/lib/agents/client-updates/final-assembly'

describe('parseAssemblyResponse', () => {
  it('parses well-formed assembly response', () => {
    const raw = JSON.stringify({
      subject: 'SEO update for Acme',
      bodyMarkdown: '## Done\n- foo',
      links: [{ label: 'GBP', url: 'https://x' }],
      suggestedAttachmentIds: ['a1', 'a2'],
    })
    const result = parseAssemblyResponse(raw)
    expect(result?.subject).toBe('SEO update for Acme')
    expect(result?.links).toHaveLength(1)
  })

  it('strips code fences', () => {
    const raw = '```json\n{"subject":"x","bodyMarkdown":"y"}\n```'
    const result = parseAssemblyResponse(raw)
    expect(result?.subject).toBe('x')
  })

  it('returns null on malformed JSON', () => {
    expect(parseAssemblyResponse('garbage')).toBeNull()
  })

  it('returns null when required fields missing', () => {
    expect(parseAssemblyResponse('{"foo": "bar"}')).toBeNull()
  })

  it('coerces missing fields to safe defaults', () => {
    const raw = JSON.stringify({ subject: 'x', bodyMarkdown: 'y' })
    const result = parseAssemblyResponse(raw)
    expect(result?.links).toEqual([])
    expect(result?.suggestedAttachmentIds).toEqual([])
  })

  it('drops malformed link entries', () => {
    const raw = JSON.stringify({
      subject: 'x',
      bodyMarkdown: 'y',
      links: [{ label: 'a', url: 'b' }, { label: 5 }, 'not an object', { url: 'c' }],
    })
    const result = parseAssemblyResponse(raw)
    expect(result?.links).toEqual([{ label: 'a', url: 'b' }])
  })

  it('drops non-string suggestedAttachmentIds', () => {
    const raw = JSON.stringify({
      subject: 'x',
      bodyMarkdown: 'y',
      suggestedAttachmentIds: ['a', 1, null, 'b'],
    })
    const result = parseAssemblyResponse(raw)
    expect(result?.suggestedAttachmentIds).toEqual(['a', 'b'])
  })
})
