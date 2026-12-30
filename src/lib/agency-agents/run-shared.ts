// What the agency agent chat and our team's website builds (src/lib/websites) both use for a run: its
// fixed texts, limits, transcript, files and stale times. Plain code: no database, no viewer.
import { RUN_STOPPED } from '@/lib/agency-agents/chat-events'
import { isAgentFileName } from '@/lib/agency-agents/file-name'
import { AGENT_NOT_AVAILABLE, type AgentRunResult } from '@/lib/agency-agents/sidecar-run'
import type { RunUsage } from '@/lib/ai-usage/usage'

export const NEW_CHAT_TITLE = 'New chat'
export const STALE_RUN_MS = 30 * 60 * 1000
export const STALE_RUN_ERROR = 'The agent stopped before finishing. Please try again.'
/** Longer than a run: a reply may wait its turn behind other runs. */
export const STALE_QUEUED_MS = 2 * 60 * 60 * 1000
export const STALE_QUEUED_ERROR = "The agent didn't get to this message in time. Please send it again."
export const ACTIVE_RUN_STATUSES = ['QUEUED', 'RUNNING'] as const

/**
 * The chat's title after its first message: the text's first 60 characters, on one line. Counted
 * by code point, so an emoji is never cut in half.
 */
export function chatTitleFrom(text: string): string {
  return Array.from(text.replace(/\s+/g, ' ').trim()).slice(0, 60).join('') || NEW_CHAT_TITLE
}

export const ALREADY_RUNNING = 'This chat is already running.'
export const BUSY = 'The agent is busy right now. Please try again in a minute.'
export const RUNNER_UNAVAILABLE = "The agent runner isn't available right now. Please try again later."
const TIMED_OUT = 'The agent took too long and was stopped.'
const GENERIC = 'Something went wrong. Please try again.'
export const NOT_RUNNABLE = "This agent isn't available yet."

/** The fixed text for a failed run's error. The raw error never goes on a screen. */
export function errorText(err: unknown): string {
  const msg = err instanceof Error ? err.message : ''
  const name = (err as { name?: unknown } | null)?.name
  // The sidecar's final errors inside the stream arrive in its own words (its src/workbench/server.ts
  // and src/agent/slots.ts); a refusal before the stream has sidecarRefusal's text.
  const text = msg.toLowerCase()
  if (text === 'chat already running' || text.startsWith('this chat is already running')) return ALREADY_RUNNING
  if (text === 'agent workbench busy' || text === 'no free slot') return BUSY
  if (text === AGENT_NOT_AVAILABLE) return NOT_RUNNABLE
  if (
    msg.startsWith("The agent runner isn't configured") ||
    msg.startsWith('Agent MCP URL not configured') ||
    msg.startsWith('Claude Code sidecar not configured') ||
    msg.startsWith('Run token unavailable')
  ) {
    return RUNNER_UNAVAILABLE
  }
  if (msg === 'Sidecar call timed out' || name === 'TimeoutError') return TIMED_OUT
  if (msg === 'Sidecar call cancelled' || name === 'AbortError') return RUN_STOPPED
  return GENERIC
}

const TRANSCRIPT_MESSAGES = 12
const TRANSCRIPT_CHARS = 16_000

function block(m: { role: 'USER' | 'ASSISTANT'; content: string }): string {
  return `${m.role === 'USER' ? 'User' : 'Agent'}: ${m.content}`
}

/**
 * The conversation so far for a fresh session: the last 12 earlier messages, oldest dropped first
 * until the whole text fits in 16,000 characters, ending with the new text (always kept).
 */
export function buildTranscript(
  messages: { role: 'USER' | 'ASSISTANT'; content: string }[],
  newText: string,
): string {
  const last = block({ role: 'USER', content: newText })
  const kept: string[] = []
  let length = last.length
  for (const m of messages.slice(-TRANSCRIPT_MESSAGES).reverse()) {
    const b = block(m)
    if (length + b.length + 2 > TRANSCRIPT_CHARS) break
    kept.unshift(b)
    length += b.length + 2
  }
  return [...kept, last].join('\n\n')
}

export const MAX_REPLY = 100_000
export const SHORTENED = '\n\n[Reply shortened]'
export const FLUSH_MS = 2_000
export const MAX_TOOL_EVENTS = 200

const MAX_FILE_BYTES = 5 * 1024 * 1024
const MAX_RUN_BYTES = 10 * 1024 * 1024
const MAX_FILES = 20

/**
 * The files to store (name rule, 5 MB each, 10 MB per run, 20 files) and lines for the rest. Files
 * the reply already has (images stored at tool time) count toward the limits, and an `./out` file
 * with an already-stored name is not stored twice.
 */
export function pickFiles(
  result: Pick<AgentRunResult, 'files' | 'skipped'>,
  existing: { name: string; size: number }[],
): { keep: { name: string; data: Buffer }[]; notSaved: string[] } {
  const keep: { name: string; data: Buffer }[] = []
  const notSaved = result.skipped.map((s) => `File not saved: ${String(s.name).slice(0, 120)}`)
  const taken = new Set(existing.map((f) => f.name))
  let total = existing.reduce((sum, f) => sum + f.size, 0)
  for (const f of result.files) {
    const name = String(f.name)
    const shown = name.slice(0, 120)
    if (!isAgentFileName(name)) {
      notSaved.push(`File not saved: ${shown} (name not allowed)`)
      continue
    }
    if (taken.has(name)) continue
    const data = Buffer.from(String(f.base64), 'base64')
    if (data.length > MAX_FILE_BYTES) {
      notSaved.push(`File not saved: ${shown} (over 5 MB)`)
    } else if (total + data.length > MAX_RUN_BYTES) {
      notSaved.push(`File not saved: ${shown} (over 10 MB in total)`)
    } else if (existing.length + keep.length >= MAX_FILES) {
      notSaved.push(`File not saved: ${shown} (over 20 files)`)
    } else {
      keep.push({ name, data })
      taken.add(name)
      total += data.length
    }
  }
  return { keep, notSaved }
}

/** The six per-reply usage columns, or nothing when no usage was seen. */
export function usageColumns(u: RunUsage | null) {
  if (!u) return {}
  return {
    inputTokens: u.inputTokens,
    outputTokens: u.outputTokens,
    cacheReadTokens: u.cacheReadTokens,
    cacheWriteTokens: u.cacheWriteTokens,
    costUsd: u.costUsd,
    numTurns: u.numTurns,
  }
}

const MIME_TYPES: Record<string, string> = {
  md: 'text/markdown',
  html: 'text/html',
  txt: 'text/plain',
  csv: 'text/csv',
  json: 'application/json',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  pdf: 'application/pdf',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  zip: 'application/zip',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}

export function mimeTypeFor(name: string): string {
  const dot = name.lastIndexOf('.')
  const ext = dot >= 0 ? name.slice(dot + 1).toLowerCase() : ''
  return MIME_TYPES[ext] ?? 'application/octet-stream'
}
