import { subscribeRun, unsubscribeRun, broadcastRunEvent, type RunSink } from '../run-broadcaster'

const decode = (u: Uint8Array) => new TextDecoder().decode(u)

describe('run-broadcaster', () => {
  it('delivers events to subscribers of a runId', () => {
    const got: string[] = []
    const sink: RunSink = { enqueue: (c) => got.push(decode(c)) }
    subscribeRun('r1', sink)
    broadcastRunEvent('r1', { type: 'started' })
    expect(got).toHaveLength(1)
    expect(got[0]).toBe('data: {"type":"started"}\n\n')
    unsubscribeRun('r1', sink)
  })

  it('does not deliver to other runIds', () => {
    const got: string[] = []
    subscribeRun('r1', { enqueue: (c) => got.push(decode(c)) })
    broadcastRunEvent('r2', { type: 'x' })
    expect(got).toHaveLength(0)
  })

  it('drops a sink that throws', () => {
    const bad: RunSink = {
      enqueue: () => {
        throw new Error('closed')
      },
    }
    subscribeRun('r3', bad)
    expect(() => broadcastRunEvent('r3', { a: 1 })).not.toThrow()
    expect(() => broadcastRunEvent('r3', { a: 2 })).not.toThrow()
  })
})
