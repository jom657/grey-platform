import prisma from '@/lib/prisma'
import type { ReplyUsageView } from '@/lib/agency-agents/chat-read'

export type RunUsage = {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  costUsd: number | null
  numTurns: number | null
  durationMs: number | null
  model: string | null
}

/** Our team's agent chats, and its Brain fills from a client's website. */
export const TEAM_CHAT_SOURCE = 'agent-chat-team'
export const TEAM_FILL_SOURCE = 'brain-fill-team'
/** Our team's website builds (src/lib/websites). */
export const WEBSITE_SOURCE = 'website'
/** An agency's report leaves these out: agencies never see that our team's runs exist. */
export const TEAM_SOURCES = [TEAM_CHAT_SOURCE, TEAM_FILL_SOURCE, WEBSITE_SOURCE]

export type UsageContext = {
  source: string
  agencyId?: string | null
  clientAccountId?: string | null
  agentKey?: string | null
  chatMessageId?: string | null
}

function count(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0
}

function numOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

/** Sums a per-model usage map (`modelUsage` or `model_usage_since_last_result`). */
function sumModels(map: Record<string, unknown>) {
  let inputTokens = 0
  let outputTokens = 0
  let cacheReadTokens = 0
  let cacheWriteTokens = 0
  let cost = 0
  let hasCost = false
  let model: string | null = null
  let best = -Infinity
  for (const [name, raw] of Object.entries(map)) {
    const v = isObj(raw) ? raw : {}
    inputTokens += count(v.inputTokens)
    outputTokens += count(v.outputTokens)
    cacheReadTokens += count(v.cacheReadInputTokens)
    cacheWriteTokens += count(v.cacheCreationInputTokens)
    const c = numOrNull(v.costUSD)
    if (c !== null) {
      cost += c
      hasCost = true
    }
    if ((c ?? 0) > best) {
      best = c ?? 0
      model = name
    }
  }
  return { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, costUsd: hasCost ? cost : null, model }
}

/**
 * Reads the usage out of a Claude Code `result` frame; null for any other frame.
 * `modelUsage` and `total_cost_usd` are cumulative in a resumed session, so for a resumed run the
 * per-result `model_usage_since_last_result` is used; without it, tokens come from the main-loop
 * `usage` and the cost is unknown (null).
 */
export function parseResultUsage(frame: unknown, opts: { resumed?: boolean } = {}): RunUsage | null {
  if (!isObj(frame) || frame.type !== 'result') return null
  const f = frame
  const resumed = opts.resumed === true
  const base = { numTurns: numOrNull(f.num_turns), durationMs: numOrNull(f.duration_ms) }

  if (isObj(f.model_usage_since_last_result)) {
    return { ...sumModels(f.model_usage_since_last_result), ...base }
  }
  if (!resumed && isObj(f.modelUsage)) {
    const s = sumModels(f.modelUsage)
    return { ...s, costUsd: numOrNull(f.total_cost_usd) ?? s.costUsd, ...base }
  }
  const u = isObj(f.usage) ? f.usage : {}
  let model: string | null = null
  if (isObj(f.modelUsage)) model = sumModels(f.modelUsage).model
  return {
    inputTokens: count(u.input_tokens),
    outputTokens: count(u.output_tokens),
    cacheReadTokens: count(u.cache_read_input_tokens),
    cacheWriteTokens: count(u.cache_creation_input_tokens),
    costUsd: resumed ? null : numOrNull(f.total_cost_usd),
    ...base,
    model,
  }
}

function sumOrNull(a: number | null, b: number | null): number | null {
  return a === null && b === null ? null : (a ?? 0) + (b ?? 0)
}

/** Adds two runs (a resume fallback that ran twice). */
export function addUsage(a: RunUsage | null, b: RunUsage): RunUsage {
  if (!a) return { ...b }
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
    costUsd: sumOrNull(a.costUsd, b.costUsd),
    numTurns: sumOrNull(a.numTurns, b.numTurns),
    durationMs: sumOrNull(a.durationMs, b.durationMs),
    model: b.model ?? a.model,
  }
}

/**
 * Collects the usage of one run from its streamed frames. Sums `result` frames (a resume fallback
 * runs twice). If the run was killed before any result arrived, falls back to an estimate from the
 * `assistant` frames' message usage (deduped by message id, last seen wins) with no dollar figure.
 */
export function createUsageAccumulator(opts: { resumed?: boolean } = {}) {
  let fromResults: RunUsage | null = null
  const messages = new Map<string, Record<string, unknown>>()
  let anon = 0
  return {
    add(frame: unknown): void {
      if (!isObj(frame)) return
      const parsed = parseResultUsage(frame, opts)
      if (parsed) {
        fromResults = addUsage(fromResults, parsed)
        return
      }
      if (frame.type !== 'assistant' || !isObj(frame.message) || !isObj(frame.message.usage)) return
      const id = typeof frame.message.id === 'string' && frame.message.id ? frame.message.id : `anon-${anon++}`
      messages.set(id, frame.message.usage)
    },
    total(): RunUsage | null {
      if (fromResults) return fromResults
      if (messages.size === 0) return null
      const est: RunUsage = {
        inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0,
        costUsd: null, numTurns: null, durationMs: null, model: null,
      }
      for (const u of messages.values()) {
        est.inputTokens += count(u.input_tokens)
        est.outputTokens += count(u.output_tokens)
        est.cacheReadTokens += count(u.cache_read_input_tokens)
        est.cacheWriteTokens += count(u.cache_creation_input_tokens)
      }
      return est
    },
  }
}

/** New tokens: input + cache writes + output. Cache reads are counted separately. */
export function newTokens(u: Pick<RunUsage, 'inputTokens' | 'outputTokens' | 'cacheWriteTokens'>): number {
  return u.inputTokens + u.outputTokens + u.cacheWriteTokens
}

type UsageRow = {
  inputTokens: number | null
  outputTokens: number | null
  cacheReadTokens: number | null
  cacheWriteTokens: number | null
  costUsd: number | null
  numTurns: number | null
  startedAt: Date | null
  finishedAt: Date | null
}

/** A reply's usage for the screen; null when the run recorded none. The cost is decided here, on the server. */
export function toUsageView(r: UsageRow, showCost: boolean): ReplyUsageView | null {
  if (r.inputTokens === null && r.outputTokens === null && r.cacheWriteTokens === null && r.cacheReadTokens === null) return null
  const inputTokens = r.inputTokens ?? 0
  const outputTokens = r.outputTokens ?? 0
  const cacheWrites = r.cacheWriteTokens ?? 0
  const view: ReplyUsageView = {
    tokens: newTokens({ inputTokens, outputTokens, cacheWriteTokens: cacheWrites }),
    cacheReads: r.cacheReadTokens ?? 0,
    inputTokens,
    outputTokens,
    cacheWrites,
    steps: r.numTurns,
    seconds: r.startedAt && r.finishedAt ? Math.max(0, Math.round((r.finishedAt.getTime() - r.startedAt.getTime()) / 1000)) : null,
  }
  if (showCost && r.costUsd !== null) view.costUsd = r.costUsd
  return view
}

/** Writes one AiUsageEvent. Never throws: measuring a call must not break it. */
export async function recordAiUsage(ctx: UsageContext, usage: RunUsage, now: Date = new Date()): Promise<void> {
  try {
    let agencyId = ctx.agencyId ?? null
    if (!agencyId && ctx.clientAccountId) {
      const c = await prisma.clientAccount.findUnique({
        where: { id: ctx.clientAccountId },
        select: { agencyId: true },
      })
      agencyId = c?.agencyId ?? null
    }
    await prisma.aiUsageEvent.create({
      data: {
        agencyId,
        clientAccountId: ctx.clientAccountId ?? null,
        agentKey: ctx.agentKey ?? null,
        source: ctx.source,
        chatMessageId: ctx.chatMessageId ?? null,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cacheReadTokens: usage.cacheReadTokens,
        cacheWriteTokens: usage.cacheWriteTokens,
        costUsd: usage.costUsd,
        numTurns: usage.numTurns,
        durationMs: usage.durationMs,
        model: usage.model,
        createdAt: now,
      },
    })
  } catch (err) {
    console.error('[ai-usage] not saved:', err)
  }
}
