// Intake form limits: 5 submissions an hour per link, 20 a day per IP.
// Access page limits (ACCESS_LIMITS below): every call, per visitor and per link.
// Redis sorted sets when available, per-process memory otherwise (single
// Railway replica, same as src/lib/muse/rate-limit.ts).

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const LIMITS = { link: { ms: HOUR, cap: 5 }, ip: { ms: DAY, cap: 20 } };

const mem = new Map<string, number[]>();

export function resetIntakeRateLimitForTests(): void {
  mem.clear();
}

async function redisClient() {
  if (!process.env.REDIS_URL) throw new Error("no redis");
  const { getRedisConnection } = await import("@/lib/agents/queue");
  return getRedisConnection();
}

async function count(bucket: string, ms: number, nowMs: number): Promise<number> {
  try {
    const redis = await redisClient();
    await redis.zremrangebyscore(bucket, "-inf", `(${nowMs - ms}`);
    return await redis.zcard(bucket);
  } catch {
    const kept = (mem.get(bucket) ?? []).filter((t) => t > nowMs - ms);
    mem.set(bucket, kept);
    return kept.length;
  }
}

async function record(bucket: string, ms: number, nowMs: number): Promise<void> {
  try {
    const redis = await redisClient();
    await redis.zadd(bucket, nowMs, `${nowMs}-${Math.random().toString(36).slice(2, 8)}`);
    await redis.pexpire(bucket, ms);
  } catch {
    mem.set(bucket, [...(mem.get(bucket) ?? []), nowMs]);
  }
}

function bucketsFor(linkKey: string, ip: string) {
  const buckets = [{ key: `intake:${linkKey}`, ...LIMITS.link }];
  if (ip) buckets.push({ key: `intake:ip:${ip}`, ...LIMITS.ip });
  return buckets;
}

/**
 * Whether another submission is allowed. Spends nothing: call
 * recordIntakeSubmission only for accepted submissions, so junk or invalid
 * posts can't lock an agency's link. `linkKey` never contains the raw token.
 */
export async function checkIntakeRateLimit(linkKey: string, ip: string, nowMs: number = Date.now()): Promise<{ ok: boolean }> {
  for (const b of bucketsFor(linkKey, ip)) {
    if ((await count(b.key, b.ms, nowMs)) >= b.cap) return { ok: false };
  }
  return { ok: true };
}

/**
 * The client's access page (/access/<token>): every action and page load counts, per visitor
 * (IP + link) and per link. Generous, so normal use never trips it. `linkKey` is a token hash.
 */
export const ACCESS_LIMITS = { tokenIp: { ms: HOUR, cap: 120 }, token: { ms: HOUR, cap: 600 } };

export async function consumeAccessRateLimit(linkKey: string, ip: string, nowMs: number = Date.now()): Promise<{ ok: boolean }> {
  const buckets = [
    { key: `access:${linkKey}:ip:${ip}`, ...ACCESS_LIMITS.tokenIp },
    { key: `access:${linkKey}`, ...ACCESS_LIMITS.token },
  ];
  for (const b of buckets) {
    if ((await count(b.key, b.ms, nowMs)) >= b.cap) return { ok: false };
  }
  for (const b of buckets) await record(b.key, b.ms, nowMs);
  return { ok: true };
}

export async function recordIntakeSubmission(linkKey: string, ip: string, nowMs: number = Date.now()): Promise<void> {
  for (const b of bucketsFor(linkKey, ip)) await record(b.key, b.ms, nowMs);
}
