import prisma from '@/lib/prisma'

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

/** Reads the usage out of a Claude Code `result` frame; null for any other frame. */
export function parseResultUsage(frame: unknown): RunUsage | null {
  if (!frame || typeof frame !== 'object') return null
  const f = frame as Record<string, unknown>
  if (f.type !== 'result') return null
  const u = (f.usage && typeof f.usage === 'object' ? f.usage : {}) as Record<string, unknown>

  let model: string | null = null
  let best = -Infinity
  if (f.modelUsage && typeof f.modelUsage === 'object') {
    for (const [name, v] of Object.entries(f.modelUsage as Record<string, unknown>)) {
      const cost = numOrNull((v as { costUSD?: unknown } | null)?.costUSD) ?? 0
      if (cost > best) {
        best = cost
        model = name
      }
    }
  }

  return {
    inputTokens: count(u.input_tokens),
    outputTokens: count(u.output_tokens),
    cacheReadTokens: count(u.cache_read_input_tokens),
    cacheWriteTokens: count(u.cache_creation_input_tokens),
    costUsd: numOrNull(f.total_cost_usd),
    numTurns: numOrNull(f.num_turns),
    durationMs: numOrNull(f.duration_ms),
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

/** New tokens: input + cache writes + output. Cache reads are counted separately. */
export function newTokens(u: Pick<RunUsage, 'inputTokens' | 'outputTokens' | 'cacheWriteTokens'>): number {
  return u.inputTokens + u.outputTokens + u.cacheWriteTokens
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
