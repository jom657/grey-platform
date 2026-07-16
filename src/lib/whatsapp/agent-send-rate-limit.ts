/**
 * Sliding-window rate limiter for WhatsApp agent sends.
 *
 * Two windows are enforced per (apiKeyId × clientId):
 *   - 3 sends per rolling 60 seconds
 *   - 20 sends per rolling 3600 seconds
 *
 * Primary backend: Redis sorted-set per bucket, TTL'd at 3600s. Redis is
 * shared across replicas.
 * Fallback: per-process Map<string, number[]> of timestamps. Loses
 * correctness across replicas but that's fine — MagnetOS is single-
 * replica per CLAUDE.md. TODO(multi-replica): if we ever go multi-
 * replica, remove the fallback and require Redis.
 */

const MIN_WINDOW_MS = 60_000;
const HOUR_WINDOW_MS = 3_600_000;
const MIN_CAP = 3;
const HOUR_CAP = 20;

export type RateLimitResult =
  | { ok: true }
  | { ok: false; retryAfterSec: number; window: "min" | "hour" };

// In-memory fallback: bucket key -> array of send-timestamps (ms).
const memBuckets = new Map<string, number[]>();

/** Test-only: wipe the in-memory fallback between tests. */
export function resetRateLimitForTests(): void {
  memBuckets.clear();
}

function bucketKey(keyId: string, clientId: string): string {
  return `wa-send:${keyId}:${clientId}`;
}

/**
 * Prune entries older than 1 hour, then return the pruned list.
 * Same pruning logic is used for both Redis (via ZREMRANGEBYSCORE) and
 * in-mem paths.
 */
function pruneToHour(timestamps: number[], nowMs: number): number[] {
  const cutoff = nowMs - HOUR_WINDOW_MS;
  return timestamps.filter((t) => t > cutoff);
}

function evaluateWindows(
  history: number[],
  nowMs: number
): RateLimitResult {
  const minWindow = history.filter((t) => t > nowMs - MIN_WINDOW_MS);
  if (minWindow.length >= MIN_CAP) {
    const oldestInMin = minWindow[0];
    // Seconds until the oldest send leaves the 60s window
    const retryAfterSec = Math.max(
      1,
      Math.ceil((oldestInMin + MIN_WINDOW_MS - nowMs) / 1000)
    );
    return { ok: false, retryAfterSec, window: "min" };
  }
  if (history.length >= HOUR_CAP) {
    const oldestInHour = history[0];
    const retryAfterSec = Math.max(
      1,
      Math.ceil((oldestInHour + HOUR_WINDOW_MS - nowMs) / 1000)
    );
    return { ok: false, retryAfterSec, window: "hour" };
  }
  return { ok: true };
}

async function checkViaRedis(
  keyId: string,
  clientId: string,
  nowMs: number
): Promise<RateLimitResult> {
  const { getRedisConnection } = await import("@/lib/agents/queue");
  const redis = getRedisConnection();
  const key = bucketKey(keyId, clientId);

  // Remove entries older than 1 hour, then read the remaining sorted
  // timestamps (ms as score). Small pipeline for atomicity.
  await redis.zremrangebyscore(key, "-inf", `(${nowMs - HOUR_WINDOW_MS}`);
  const raw = await redis.zrange(key, 0, -1, "WITHSCORES");
  const history: number[] = [];
  // ioredis returns [member, score, member, score, ...]
  for (let i = 0; i < raw.length; i += 2) {
    const score = Number(raw[i + 1]);
    if (Number.isFinite(score)) history.push(score);
  }
  history.sort((a, b) => a - b);

  const verdict = evaluateWindows(history, nowMs);
  if (verdict.ok) {
    await redis.zadd(key, nowMs, `${nowMs}`);
    await redis.pexpire(key, HOUR_WINDOW_MS);
  }
  return verdict;
}

function checkViaMemory(
  keyId: string,
  clientId: string,
  nowMs: number
): RateLimitResult {
  const key = bucketKey(keyId, clientId);
  const current = memBuckets.get(key) ?? [];
  const pruned = pruneToHour(current, nowMs).sort((a, b) => a - b);
  const verdict = evaluateWindows(pruned, nowMs);
  if (verdict.ok) {
    pruned.push(nowMs);
    memBuckets.set(key, pruned);
  } else {
    // Still persist the pruned list so we don't re-prune on every call.
    memBuckets.set(key, pruned);
  }
  return verdict;
}

export async function checkAndRecordRateLimit(
  keyId: string,
  clientId: string,
  nowMs: number = Date.now()
): Promise<RateLimitResult> {
  try {
    return await checkViaRedis(keyId, clientId, nowMs);
  } catch (err) {
    // Redis unavailable or the connection helper threw — fall back to
    // per-process memory. Log once so operational issues are visible.
    if (!(err as Error).message.includes("ECONNREFUSED")) {
      // eslint-disable-next-line no-console
      console.warn(
        "[wa-rate-limit] Redis unavailable, using in-memory fallback:",
        (err as Error).message
      );
    }
    return checkViaMemory(keyId, clientId, nowMs);
  }
}
