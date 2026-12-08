/**
 * Per-chat sliding-window limit for the agent MCP: 120 calls per 10 minutes.
 * Redis sorted set when available, per-process memory otherwise (single Railway
 * replica, same caveat as the Muse limiter this mirrors).
 */

export const AGENT_MCP_LIMIT = { ms: 600_000, cap: 120 } as const

export type AgentMcpRateResult = { ok: true } | { ok: false; retryAfterSec: number }

const mem = new Map<string, number[]>()

export function resetAgentMcpRateLimitForTests(): void {
  mem.clear()
}

/** Pure: decide against a sorted history of timestamps (ms). */
function evaluate(history: number[], nowMs: number): AgentMcpRateResult {
  const inWindow = history.filter((t) => t > nowMs - AGENT_MCP_LIMIT.ms)
  if (inWindow.length >= AGENT_MCP_LIMIT.cap) {
    return { ok: false, retryAfterSec: Math.max(1, Math.ceil((inWindow[0] + AGENT_MCP_LIMIT.ms - nowMs) / 1000)) }
  }
  return { ok: true }
}

async function viaRedis(bucket: string, nowMs: number): Promise<AgentMcpRateResult> {
  const { getRedisConnection } = await import('@/lib/agents/queue')
  const redis = getRedisConnection()
  await redis.zremrangebyscore(bucket, '-inf', `(${nowMs - AGENT_MCP_LIMIT.ms}`)
  const raw = await redis.zrange(bucket, 0, -1, 'WITHSCORES')
  const history: number[] = []
  for (let i = 0; i < raw.length; i += 2) {
    const score = Number(raw[i + 1])
    if (Number.isFinite(score)) history.push(score)
  }
  history.sort((a, b) => a - b)
  const verdict = evaluate(history, nowMs)
  if (verdict.ok) {
    await redis.zadd(bucket, nowMs, `${nowMs}-${Math.random().toString(36).slice(2, 8)}`)
    await redis.pexpire(bucket, AGENT_MCP_LIMIT.ms)
  }
  return verdict
}

function viaMemory(bucket: string, nowMs: number): AgentMcpRateResult {
  const history = (mem.get(bucket) ?? []).filter((t) => t > nowMs - AGENT_MCP_LIMIT.ms).sort((a, b) => a - b)
  const verdict = evaluate(history, nowMs)
  if (verdict.ok) history.push(nowMs)
  mem.set(bucket, history)
  return verdict
}

export async function checkAgentMcpRateLimit(chatId: string, nowMs: number = Date.now()): Promise<AgentMcpRateResult> {
  const bucket = `agent-mcp:${chatId}`
  try {
    return await viaRedis(bucket, nowMs)
  } catch {
    return viaMemory(bucket, nowMs)
  }
}
