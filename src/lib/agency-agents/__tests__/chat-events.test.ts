import { chatChannel, condenseFrame } from '../chat-events'

describe('chatChannel', () => {
  it('names the chat channel', () => {
    expect(chatChannel('c1')).toBe('agent-chat:c1')
  })
})

describe('condenseFrame', () => {
  it('turns a sidecar queued frame into the waiting status', () => {
    expect(condenseFrame({ type: 'queued', runId: 'r1', ahead: 2 })).toEqual({
      type: 'status',
      text: 'Waiting for a free slot…',
    })
  })

  it('turns assistant text into a text event', () => {
    const frame = { type: 'assistant', message: { content: [{ type: 'text', text: 'Hello there' }] } }
    expect(condenseFrame(frame)).toEqual({ type: 'text', text: 'Hello there' })
  })

  it('turns an agent MCP tool call into its status line', () => {
    const frame = {
      type: 'assistant',
      message: { content: [{ type: 'tool_use', id: 't1', name: 'mcp__agency-agents__get_rankings', input: {} }] },
    }
    expect(condenseFrame(frame)).toEqual({ type: 'status', text: 'Checking rankings…' })
  })

  it('knows built-in tools by name', () => {
    const frame = { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'WebSearch', input: {} }] } }
    expect(condenseFrame(frame)).toEqual({ type: 'status', text: 'Searching the web…' })
  })

  it('returns null for an unknown tool', () => {
    const frame = { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: {} }] } }
    expect(condenseFrame(frame)).toBeNull()
  })

  it.each(['ping', 'started', 'dequeued', 'done', 'error', 'result', 'user', 'system'])('returns null for %s', (type) => {
    expect(condenseFrame({ type, result: 'x', message: 'y' })).toBeNull()
  })

  it('returns null for junk', () => {
    expect(condenseFrame(null)).toBeNull()
    expect(condenseFrame('text')).toBeNull()
    expect(condenseFrame({ type: 'assistant' })).toBeNull()
    expect(condenseFrame({ type: 'assistant', message: { content: [{ type: 'text', text: '' }] } })).toBeNull()
  })
})
