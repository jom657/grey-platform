/**
 * Per-client (project) sliding-window limits for the Muse connector. All keys
 * of one project share the buckets, so rotating or adding keys can't raise
 * the ceiling.
 *
 *   read:  120 / minute
 *   write:  10 / minute and 60 / hour
 *
 * Redis sorted sets when available, per-process memory otherwise (single
 * Railway replica, same caveat as the WhatsApp send limiter).
 */

export type MuseRateKind = "read" | "write";

type Window = { ms: number; cap: number };

export const MUSE_LIMITS: Record<MuseRateKind, Window[]> = {
  read: [{ ms: 60_000, cap: 120 }],
  write: [
    { ms: 60_000, cap: 10 },
    { ms: 3_600_000, cap: 60 },
  ],
};

export type MuseRateResult = { ok: true } | { ok: false; retryAfterSec: number };

const mem = new Map<string, number[]>();

export function resetMuseRateLimitForTests(): void {
  mem.clear();
}

function longest(kind: MuseRateKind): number {
  return Math.max(...MUSE_LIMITS[kind].map((w) => w.ms));
}

/** Pure: decide against a sorted history of timestamps (ms). */
export function evaluateMuseWindows(kind: MuseRateKind, history: number[], nowMs: number): MuseRateResult {
  for (const w of MUSE_LIMITS[kind]) {
    const inWindow = history.filter((t) => t > nowMs - w.ms);
    if (inWindow.length >= w.cap) {
      const retryAfterSec = Math.max(1, Math.ceil((inWindow[0] + w.ms - nowMs) / 1000));
      return { ok: false, retryAfterSec };
    }
  }
  return { ok: true };
}

async function viaRedis(bucket: string, kind: MuseRateKind, nowMs: number): Promise<MuseRateResult> {
  const { getRedisConnection } = await import("@/lib/agents/queue");
  const redis = getRedisConnection();
  const span = longest(kind);
  await redis.zremrangebyscore(bucket, "-inf", `(${nowMs - span}`);
  const raw = await redis.zrange(bucket, 0, -1, "WITHSCORES");
  const history: number[] = [];
  for (let i = 0; i < raw.length; i += 2) {
    const score = Number(raw[i + 1]);
    if (Number.isFinite(score)) history.push(score);
  }
  history.sort((a, b) => a - b);
  const verdict = evaluateMuseWindows(kind, history, nowMs);
  if (verdict.ok) {
    await redis.zadd(bucket, nowMs, `${nowMs}-${Math.random().toString(36).slice(2, 8)}`);
    await redis.pexpire(bucket, span);
  }
  return verdict;
}

function viaMemory(bucket: string, kind: MuseRateKind, nowMs: number): MuseRateResult {
  const span = longest(kind);
  const history = (mem.get(bucket) ?? []).filter((t) => t > nowMs - span).sort((a, b) => a - b);
  const verdict = evaluateMuseWindows(kind, history, nowMs);
  if (verdict.ok) history.push(nowMs);
  mem.set(bucket, history);
  return verdict;
}

export async function checkMuseRateLimit(
  projectId: string,
  kind: MuseRateKind,
  nowMs: number = Date.now()
): Promise<MuseRateResult> {
  const bucket = `muse:${kind}:${projectId}`;
  try {
    return await viaRedis(bucket, kind, nowMs);
  } catch {
    return viaMemory(bucket, kind, nowMs);
  }
}
