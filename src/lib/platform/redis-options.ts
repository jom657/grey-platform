// Redis connection options (final review I-1).
//
// ioredis ends a connection for good when retryStrategy returns null, so the
// old "give up after 3 tries" strategy left the process without queues or
// workers after any Redis blip longer than ~1s, until a manual restart. Both
// connections now retry forever with a capped backoff.
//
// Two roles (BullMQ guidance, and the O2 ruling's intent):
// - producer: queues, rate limits, health. Offline queue off and one retry per
//   command, so an enqueue from a request fails fast while Redis is down (the
//   caller's fallback or error path runs) instead of hanging.
// - worker: BullMQ Workers. maxRetriesPerRequest null (BullMQ requires it) and
//   the offline queue on, so a worker waits out an outage and resumes by itself.
import IORedis, { type RedisOptions } from "ioredis";
import { redisConfigured } from "@/lib/platform/redis-config";

export type RedisRole = "producer" | "worker";

export interface RetryTuning {
  /** Delay added per attempt (ms). Default 500. */
  stepMs?: number;
  /** Largest delay between attempts (ms). Default 10s. */
  capMs?: number;
}

/** Delay before reconnect attempt `times`; never null, so ioredis never gives up. */
export function redisRetryDelay(times: number, tuning: RetryTuning = {}): number {
  const step = tuning.stepMs ?? 500;
  const cap = tuning.capMs ?? 10_000;
  return Math.min(Math.max(1, times) * step, cap);
}

export function redisConnectionOptions(role: RedisRole, tuning: RetryTuning = {}): RedisOptions {
  const common: RedisOptions = {
    retryStrategy: (times: number) => redisRetryDelay(times, tuning),
    lazyConnect: true,
  };
  return role === "worker"
    ? { ...common, maxRetriesPerRequest: null, enableOfflineQueue: true }
    : { ...common, maxRetriesPerRequest: 1, enableOfflineQueue: false };
}

export function createRedisConnection(role: RedisRole, url: string, tuning: RetryTuning = {}): IORedis {
  const conn = new IORedis(url, redisConnectionOptions(role, tuning));
  let lost = false;
  conn.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "ECONNREFUSED" || err.code === "ENOTFOUND" || err.code === "ECONNRESET") {
      // Redis unavailable: ioredis keeps retrying; log once per outage (not in
      // local dev without REDIS_URL, where the inline fallbacks are expected).
      if (!lost && redisConfigured()) console.warn(`[redis] ${role} connection lost (${err.code}); reconnecting`);
      lost = true;
    } else {
      console.error(`[redis] ${role} unexpected error:`, err.message);
    }
  });
  conn.on("ready", () => {
    if (lost) console.log(`[redis] ${role} connection restored`);
    lost = false;
  });
  return conn;
}
