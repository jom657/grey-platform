// Runs one queued agent chat reply (Plan 5, Task 3). The worker calls runChatMessage with the
// ASSISTANT message's id; run state lives on that message (Decision 2). This is platform code: it
// reads the chat and agency with raw prisma, the agency's tools go through the run token.
import prisma from '@/lib/prisma'
import { broadcastRunEvent } from '@/lib/agents/skills/run-broadcaster'
import { chatChannel, condenseFrame, RUN_STOPPED, WAITING_STATUS, type ChatEvent } from '@/lib/agency-agents/chat-events'
import { ASSISTANT_KEY } from '@/lib/agency-agents/brain-profile'
import { agentAccessBlock } from '@/lib/agency-agents/features'
import { isAgentFileName } from '@/lib/agency-agents/mcp/propose-tools'
import { registerRun, unregisterRun } from '@/lib/agency-agents/run-registry'
import { mimeTypeFor } from '@/lib/agency-agents/run-files'
import { signAgentRunToken } from '@/lib/agency-agents/run-token'
import { AGENT_NOT_AVAILABLE, agentChannelFor, RunRefusedError, runAgencyAgent, type AgentRunResult } from '@/lib/agency-agents/sidecar-run'
import { createUsageAccumulator, recordAiUsage, TEAM_CHAT_SOURCE, type RunUsage } from '@/lib/ai-usage/usage'
import { addAgentRunSeconds, agentRunCapBlock, recordAgentRun, releaseAgentRun } from '@/lib/agency-agents/usage'

const ALREADY_RUNNING = 'This chat is already running.'
const BUSY = 'The agent is busy right now. Please try again in a minute.'
export const RUNNER_UNAVAILABLE = "The agent runner isn't available right now. Please try again later."
const TIMED_OUT = 'The agent took too long and was stopped.'
const GENERIC = 'Something went wrong. Please try again.'
const NOT_RUNNABLE = "This agent isn't available yet."

function errorText(err: unknown): string {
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

/** A fixed message staff may see for a failed run. The raw error goes to the server log only. */
export function publicAgentError(err: unknown): string {
  console.error('[agent-chat] run failed:', err)
  return errorText(err)
}

// Texts of errors that only come before the agent starts, in the stream or from our own setup.
const BEFORE_START = new Set([ALREADY_RUNNING, BUSY, NOT_RUNNABLE, RUNNER_UNAVAILABLE])

/** True when the run was refused before the agent started, so it used nothing. */
function neverStarted(err: unknown): boolean {
  return err instanceof RunRefusedError || BEFORE_START.has(errorText(err))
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

const MAX_REPLY = 100_000
const SHORTENED = '\n\n[Reply shortened]'
const FLUSH_MS = 2_000
const MAX_TOOL_EVENTS = 200

const MAX_FILE_BYTES = 5 * 1024 * 1024
const MAX_RUN_BYTES = 10 * 1024 * 1024
const MAX_FILES = 20

/**
 * The files to store (name rule, 5 MB each, 10 MB per run, 20 files) and lines for the rest. Files
 * the reply already has (images stored at tool time) count toward the limits, and an `./out` file
 * with an already-stored name is not stored twice.
 */
function pickFiles(
  result: AgentRunResult,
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
function usageColumns(u: RunUsage | null) {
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

export async function runChatMessage(
  messageId: string,
  deps: { run?: typeof runAgencyAgent; now?: () => Date } = {},
): Promise<void> {
  const run = deps.run ?? runAgencyAgent
  const now = deps.now ?? (() => new Date())

  const message = await prisma.agentChatMessage.findUnique({
    where: { id: messageId },
    include: {
      chat: {
        include: {
          agency: { select: { id: true, kind: true, features: true } },
          clientAccount: { select: { businessName: true } },
        },
      },
    },
  })
  if (!message || message.role !== 'ASSISTANT' || message.status !== 'QUEUED') return

  const { chat } = message
  const { agency } = chat
  const channel = chatChannel(chat.id)
  const send = (event: ChatEvent) => broadcastRunEvent(channel, event)

  // Refuses a reply before it is claimed. Only while still QUEUED: a Stop meanwhile keeps STOPPED.
  const fail = async (error: string) => {
    const failed = await prisma.agentChatMessage.updateMany({
      where: { id: message.id, status: 'QUEUED' },
      data: { status: 'FAILED', error, finishedAt: now() },
    })
    if (failed.count > 0) send({ type: 'error', message: error })
  }
  // Old SEO, Content and Ads chats run with the one agent too; Sonic was never available.
  if (chat.agentKey === 'sonic') return fail(NOT_RUNNABLE)
  const agentKey = ASSISTANT_KEY
  // The chat's own level decides, whoever sent the message. The agency's monthly runs (the cap and
  // the count) are for its own chats only.
  const { access } = chat
  const countsForAgency = access === 'AGENCY'
  const blocked = agentAccessBlock(agency, access) ?? (countsForAgency ? await agentRunCapBlock(agency.id) : null)
  if (blocked) return fail(blocked)

  const startedAt = now()
  // Only while still QUEUED: another worker or a Stop may have got there first.
  const claimed = await prisma.agentChatMessage.updateMany({
    where: { id: message.id, status: 'QUEUED' },
    data: { status: 'RUNNING', startedAt, error: null },
  })
  if (claimed.count === 0) return

  const controller = registerRun(message.id)
  const toolEvents: string[] = []
  let buffer = ''
  let lastFlush = startedAt.getTime()
  let flushing: Promise<unknown> = Promise.resolve()
  // Summed over every `result` frame (a resume fallback runs twice). Tokens were spent whether or not
  // the reply could still be saved, so the event is written once, whatever the final update matched.
  // A resumed chat's frames carry session-cumulative totals, so only that reply's share is counted.
  // A run that is stopped or times out has no result frame: the accumulator then estimates tokens.
  const usageAcc = createUsageAccumulator({ resumed: !!chat.sidecarSessionId })
  let usageRecorded = false
  const recordUsageOnce = async () => {
    const usage = usageAcc.total()
    if (!usage || usageRecorded) return
    usageRecorded = true
    await recordAiUsage(
      {
        source: access === 'TEAM' ? TEAM_CHAT_SOURCE : 'agent-chat',
        agencyId: agency.id,
        clientAccountId: chat.clientAccountId,
        agentKey,
        chatMessageId: message.id,
      },
      usage,
    )
  }

  let counted = false
  try {
    if (countsForAgency) {
      await recordAgentRun(agency.id, 0, startedAt)
      counted = true
    }
    send({ type: 'status', text: 'Starting…' })

    const history = await prisma.agentChatMessage.findMany({
      where: { chatId: chat.id, id: { not: message.id }, createdAt: { lte: message.createdAt } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 40,
      select: { role: true, content: true },
    })
    history.reverse()
    const triggerIndex = history.map((m) => m.role).lastIndexOf('USER')
    if (triggerIndex < 0) throw new Error('No user message before the queued reply')
    const newText = history[triggerIndex].content
    const earlier = history.slice(0, triggerIndex).filter((m) => m.content.trim() !== '')

    const intro = chat.clientAccountId
      ? `The client for this chat is ${chat.clientAccount?.businessName ?? 'unnamed'} (clientAccountId ${chat.clientAccountId}).`
      : 'This is an agency-level chat: no client is chosen yet.'
    const prompt = `${intro}\n\n${buildTranscript(earlier, newText)}`

    const runToken = signAgentRunToken(
      { agencyId: agency.id, clientAccountId: chat.clientAccountId ?? null, chatId: chat.id, agentKey, access },
      { ttlSeconds: 1800 },
    )
    if (!runToken) throw new Error('Run token unavailable (AUTH_SECRET is unset)')

    const result = await run({
      runId: message.id,
      agencyId: agency.id,
      chatId: chat.id,
      agentKey,
      access,
      channel: agentChannelFor(access),
      prompt,
      ...(chat.sidecarSessionId ? { resume: { sessionId: chat.sidecarSessionId, prompt: newText } } : {}),
      runToken,
      signal: controller.signal,
      onFrame: (frame) => {
        usageAcc.add(frame)
        const event = condenseFrame(frame)
        if (!event) return
        send(event)
        if (event.type === 'status' && event.text !== WAITING_STATUS && toolEvents.length < MAX_TOOL_EVENTS) {
          toolEvents.push(event.text)
        }
        if (event.type === 'text') {
          buffer += buffer ? `\n\n${event.text}` : event.text
          const t = now().getTime()
          if (t - lastFlush >= FLUSH_MS) {
            lastFlush = t
            const content = buffer
            flushing = flushing
              .then(() => prisma.agentChatMessage.update({ where: { id: message.id }, data: { content } }))
              .catch((e) => console.error('[agent-chat] partial reply not saved:', e))
          }
        }
      },
    })
    await flushing

    const content = result.result.length > MAX_REPLY ? result.result.slice(0, MAX_REPLY) + SHORTENED : result.result
    const finishedAt = now()
    const link = {
      where: { chatId: chat.id, messageId: null, createdAt: { gte: startedAt } },
      data: { messageId: message.id },
    }
    // DONE only while still RUNNING: a Stop or the 30-minute stale check may have ended the reply
    // meanwhile. Then nothing else is saved (session, files, links) and no `done` goes out.
    const finished = await prisma.$transaction(async (tx) => {
      const existing = await tx.agentFile.findMany({
        where: { chatId: chat.id, messageId: message.id },
        select: { name: true, size: true },
      })
      const { keep, notSaved } = pickFiles(result, existing)
      const done = await tx.agentChatMessage.updateMany({
        where: { id: message.id, status: 'RUNNING' },
        data: {
          status: 'DONE',
          content,
          finishedAt,
          error: null,
          toolEvents: [...toolEvents, ...notSaved].slice(0, MAX_TOOL_EVENTS),
          // Large files stay on the sidecar for 7 days; only their names, sizes and hashes are kept here.
          largeFiles: result.largeFiles,
          ...usageColumns(usageAcc.total()),
        },
      })
      if (done.count === 0) return false
      if (result.sessionId) {
        await tx.agentChat.update({ where: { id: chat.id }, data: { sidecarSessionId: result.sessionId } })
      }
      if (keep.length) {
        await tx.agentFile.createMany({
          data: keep.map((f) => ({
            chatId: chat.id,
            messageId: message.id,
            name: f.name,
            size: f.data.length,
            mimeType: mimeTypeFor(f.name),
            data: new Uint8Array(f.data),
          })),
        })
      }
      await tx.agentDeliverable.updateMany(link)
      await tx.agentProposal.updateMany(link)
      return true
    })
    await recordUsageOnce()
    if (!finished) {
      console.error('[agent-chat] reply ended elsewhere before the run finished:', message.id)
      return
    }

    if (countsForAgency) {
      const seconds = Math.max(0, Math.round((finishedAt.getTime() - startedAt.getTime()) / 1000))
      await addAgentRunSeconds(agency.id, seconds).catch((e) => console.error('[agent-chat] run seconds not saved:', e))
    }
    send({ type: 'done', messageId: message.id })
  } catch (err) {
    await flushing
    if (counted && neverStarted(err)) {
      await releaseAgentRun(agency.id, startedAt).catch((e) => console.error('[agent-chat] refused run not given back:', e))
    }
    const stopped = controller.signal.aborted
    const error = stopped ? RUN_STOPPED : publicAgentError(err)
    if (stopped) console.error('[agent-chat] run stopped:', err)
    // Only while still RUNNING: a Stop's own fallback or the stale check may have ended it already
    // (and told the stream), so a second error isn't sent.
    let ended = true
    try {
      const res = await prisma.agentChatMessage.updateMany({
        where: { id: message.id, status: 'RUNNING' },
        data: { status: stopped ? 'STOPPED' : 'FAILED', error, finishedAt: now(), ...usageColumns(usageAcc.total()) },
      })
      ended = res.count > 0
    } catch (e) {
      console.error('[agent-chat] failed run not saved:', e)
    }
    await recordUsageOnce()
    if (ended) send({ type: 'error', message: error })
  } finally {
    unregisterRun(message.id)
  }
}
