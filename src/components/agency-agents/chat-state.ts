// Pure helpers behind the agent chat panel (Plan 5, Task 7): the live state of one run as its
// stream events arrive, and small labels. No React, no server code, so Jest tests them directly.
import type { ChatEvent } from '@/lib/agency-agents/chat-events'

/** What the panel shows for the reply that is running, built from the chat's stream. */
export type LiveRun = {
  messageId: string | null
  statusLine: string | null
  text: string
  ended: 'done' | 'error' | null
  error: string | null
}

export function newLiveRun(messageId: string | null): LiveRun {
  return { messageId, statusLine: null, text: '', ended: null, error: null }
}

const SNAPSHOT_DONE = 'DONE'
const SNAPSHOT_FAILED = ['FAILED', 'STOPPED']

/**
 * The run after one stream event. `text` appends; `snapshot` replaces the text only when it is
 * longer (a held `text` may repeat part of it; the reload on the run's end corrects that) and,
 * when the reply had already finished before the stream opened (its `done` or `error` went out
 * before the subscription), ends the run so the panel reloads. Events after the end change nothing.
 */
export function applyChatEvent(run: LiveRun, e: ChatEvent): LiveRun {
  if (run.ended) return run
  switch (e.type) {
    case 'snapshot': {
      const text = e.content.length > run.text.length ? e.content : run.text
      if (e.status === SNAPSHOT_DONE) return { ...run, text, ended: 'done' }
      if (SNAPSHOT_FAILED.includes(e.status)) return { ...run, text, ended: 'error' }
      return text === run.text ? run : { ...run, text }
    }
    case 'status':
      return { ...run, statusLine: e.text }
    case 'text':
      return { ...run, text: run.text + e.text }
    case 'done':
      return { ...run, messageId: e.messageId, ended: 'done' }
    case 'error':
      return { ...run, ended: 'error', error: e.message }
    default:
      return run
  }
}

/** How often the panel re-reads a chat while its run is live, in case a stream event was missed. */
export const RUN_POLL_MS = 12_000

const ACTIVE_STATUSES = ['QUEUED', 'RUNNING']

/**
 * The assistant reply that is queued or running, when the chat says a run is live; else null.
 * The panel follows the stream while there is one and reloads (stops polling) once there isn't.
 */
export function activeReply<M extends { id: string; role: string; status: string | null }>(view: {
  running: boolean
  messages: M[]
}): M | null {
  if (!view.running) return null
  return (
    view.messages.find((m) => m.role === 'ASSISTANT' && m.status !== null && ACTIVE_STATUSES.includes(m.status)) ??
    null
  )
}

/** True once the run ended: the panel then reloads the chat for the saved reply and its work. */
export function shouldReload(run: LiveRun): boolean {
  return run.ended !== null
}

/** A file size for people: "512 B", "3.4 KB", "2.5 MB". */
export function fileSizeLabel(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes || 0))} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** A deliverable kind in words: `BLOG_POST` → "Blog post". */
export function kindLabel(kind: string): string {
  const words = kind.toLowerCase().split('_').filter(Boolean).join(' ')
  return words ? words[0].toUpperCase() + words.slice(1) : ''
}
