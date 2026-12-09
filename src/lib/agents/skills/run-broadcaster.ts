export type RunSink = { enqueue: (chunk: Uint8Array) => void }

// Kept on globalThis: Next loads separate copies of this module for instrumentation (the workers
// that broadcast), server actions and route handlers (the SSE streams that subscribe). One
// process (single Railway instance), but not one module instance.
const g = globalThis as typeof globalThis & { __runChannels?: Map<string, Set<RunSink>> }
const channels = (g.__runChannels ??= new Map<string, Set<RunSink>>())
const encoder = new TextEncoder()

export function subscribeRun(runId: string, sink: RunSink): void {
  let set = channels.get(runId)
  if (!set) {
    set = new Set()
    channels.set(runId, set)
  }
  set.add(sink)
}

export function unsubscribeRun(runId: string, sink: RunSink): void {
  const set = channels.get(runId)
  if (!set) return
  set.delete(sink)
  if (set.size === 0) channels.delete(runId)
}

export function broadcastRunEvent(runId: string, event: unknown): void {
  const set = channels.get(runId)
  if (!set) return
  const chunk = encoder.encode(`data: ${JSON.stringify(event)}\n\n`)
  for (const sink of [...set]) {
    try {
      sink.enqueue(chunk)
    } catch {
      set.delete(sink)
    }
  }
  if (set.size === 0) channels.delete(runId)
}
