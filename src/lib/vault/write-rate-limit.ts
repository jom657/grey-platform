/**
 * Sliding-window rate limiter for agent credential writes (vault MCP tools).
 * Enforced per (apiKeyId × clientAccountId):
 *   - 10 writes per rolling 60 seconds
 *   - 60 writes per rolling 3600 seconds
 *
 * Redis sorted-set primary (shared across replicas), per-process Map fallback.
 * Mirrors src/lib/whatsapp/agent-send-rate-limit.ts. Single-replica per CLAUDE.md;
 * the in-memory fallback loses correctness across replicas (TODO multi-replica).
 */

const MIN_WINDOW_MS = 60_000;
const HOUR_WINDOW_MS = 3_600_000;
const MIN_CAP = 10;
const HOUR_CAP = 60;

export type VaultWriteRateResult =
  | { ok: true }
  | { ok: false; retryAfterSec: number; window: "min" | "hour" };

const memBuckets = new Map<string, number[]>();

/** Test-only: wipe the in-memory fallback between tests. */
export function resetVaultWriteRateLimitForTests(): void {
  memBuckets.clear();
}

const bucketKey = (keyId: string, clientId: string) => `vault-write:${keyId}:${clientId}`;

function evaluate(history: number[], nowMs: number): VaultWriteRateResult {
  const inMin = history.filter((t) => t > nowMs - MIN_WINDOW_MS);
  if (inMin.length >= MIN_CAP) {
    return { ok: false, window: "min", retryAfterSec: Math.max(1, Math.ceil((inMin[0] + MIN_WINDOW_MS - nowMs) / 1000)) };
  }
  if (history.length >= HOUR_CAP) {
    return { ok: false, window: "hour", retryAfterSec: Math.max(1, Math.ceil((history[0] + HOUR_WINDOW_MS - nowMs) / 1000)) };
  }
  return { ok: true };
}

async function viaRedis(keyId: string, clientId: string, nowMs: number): Promise<VaultWriteRateResult> {
  const { getRedisConnection } = await import("@/lib/agents/queue");
  const redis = getRedisConnection();
  const key = bucketKey(keyId, clientId);
  await redis.zremrangebyscore(key, "-inf", `(${nowMs - HOUR_WINDOW_MS}`);
  const raw = await redis.zrange(key, 0, -1, "WITHSCORES");
  const history: number[] = [];
  for (let i = 0; i < raw.length; i += 2) {
    const score = Number(raw[i + 1]);
    if (Number.isFinite(score)) history.push(score);
  }
  history.sort((a, b) => a - b);
  const verdict = evaluate(history, nowMs);
  if (verdict.ok) {
    await redis.zadd(key, nowMs, `${nowMs}`);
    await redis.pexpire(key, HOUR_WINDOW_MS);
  }
  return verdict;
}

function viaMemory(keyId: string, clientId: string, nowMs: number): VaultWriteRateResult {
  const key = bucketKey(keyId, clientId);
  const pruned = (memBuckets.get(key) ?? []).filter((t) => t > nowMs - HOUR_WINDOW_MS).sort((a, b) => a - b);
  const verdict = evaluate(pruned, nowMs);
  if (verdict.ok) pruned.push(nowMs);
  memBuckets.set(key, pruned);
  return verdict;
}

export async function checkVaultWriteRateLimit(
  keyId: string,
  clientId: string,
  nowMs: number = Date.now()
): Promise<VaultWriteRateResult> {
  try {
    return await viaRedis(keyId, clientId, nowMs);
  } catch (err) {
    if (!(err as Error).message?.includes("ECONNREFUSED")) {
      console.warn("[vault-rate-limit] Redis unavailable, using in-memory fallback:", (err as Error).message);
    }
    return viaMemory(keyId, clientId, nowMs);
  }
}
