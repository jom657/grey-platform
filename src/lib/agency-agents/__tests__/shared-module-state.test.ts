// Next loads separate copies of a module for instrumentation (the worker), server actions and
// route handlers. The run broadcaster and the run registry keep their state on globalThis, so a
// run registered or broadcast in one copy is seen by another (final review finding 1).

type Broadcaster = typeof import('@/lib/agents/skills/run-broadcaster')
type Registry = typeof import('@/lib/agency-agents/run-registry')

function loadTwice<T>(path: string): [T, T] {
  let a: T | undefined
  let b: T | undefined
  jest.isolateModules(() => {
    a = jest.requireActual(path) as T
  })
  jest.isolateModules(() => {
    b = jest.requireActual(path) as T
  })
  return [a as T, b as T]
}

describe('module state shared across module copies', () => {
  it('a subscriber in one copy of the broadcaster gets a broadcast from another copy', () => {
    const [one, two] = loadTwice<Broadcaster>('@/lib/agents/skills/run-broadcaster')
    expect(one).not.toBe(two)
    const got: string[] = []
    const sink = { enqueue: (c: Uint8Array) => got.push(new TextDecoder().decode(c)) }
    one.subscribeRun('shared-run', sink)
    two.broadcastRunEvent('shared-run', { type: 'done' })
    expect(got).toEqual(['data: {"type":"done"}\n\n'])
    two.unsubscribeRun('shared-run', sink)
    one.broadcastRunEvent('shared-run', { type: 'late' })
    expect(got).toHaveLength(1)
  })

  it('abortRun in one copy of the registry aborts a run registered in another copy', () => {
    const [worker, action] = loadTwice<Registry>('@/lib/agency-agents/run-registry')
    expect(worker).not.toBe(action)
    const controller = worker.registerRun('shared-msg')
    expect(action.abortRun('shared-msg')).toBe(true)
    expect(controller.signal.aborted).toBe(true)
    action.unregisterRun('shared-msg')
    expect(worker.abortRun('shared-msg')).toBe(false)
  })

  it('run places are shared between copies of the registry, at both levels', () => {
    const [one, two] = loadTwice<Registry>('@/lib/agency-agents/run-registry')
    for (const access of ['AGENCY', 'TEAM'] as const) {
      const slot = { agencyId: 'agency-shared', access }
      expect(one.acquireRunSlot(slot)).toBe(true)
      expect(two.acquireRunSlot(slot)).toBe(false)
      two.releaseRunSlot(slot)
      expect(one.acquireRunSlot(slot)).toBe(true)
      one.releaseRunSlot(slot)
    }
  })
})
