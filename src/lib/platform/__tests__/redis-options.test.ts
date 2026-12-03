import { redisConnectionOptions, redisRetryDelay } from "@/lib/platform/redis-options";

describe("redisRetryDelay (final review I-1)", () => {
  it("never gives up, however long the outage", () => {
    for (const times of [1, 2, 3, 4, 10, 100, 10_000, 1_000_000]) {
      const delay = redisRetryDelay(times);
      expect(typeof delay).toBe("number");
      expect(delay).toBeGreaterThan(0);
    }
  });

  it("backs off and is capped at 10s", () => {
    expect(redisRetryDelay(1)).toBe(500);
    expect(redisRetryDelay(2)).toBe(1000);
    expect(redisRetryDelay(5)).toBe(2500);
    expect(redisRetryDelay(20)).toBe(10_000);
    expect(redisRetryDelay(1_000_000)).toBe(10_000);
  });
});

describe("redisConnectionOptions", () => {
  it("producer connection fails fast while Redis is down (O2: enqueue from a request never hangs)", () => {
    const o = redisConnectionOptions("producer");
    expect(o.enableOfflineQueue).toBe(false);
    expect(o.maxRetriesPerRequest).toBe(1);
    expect(o.retryStrategy?.(3)).toBe(1500);
    expect(o.retryStrategy?.(50)).toBe(10_000);
    expect(o.lazyConnect).toBe(true);
  });

  it("worker connection waits for Redis (BullMQ: maxRetriesPerRequest null, offline queue on)", () => {
    const o = redisConnectionOptions("worker");
    expect(o.maxRetriesPerRequest).toBeNull();
    expect(o.enableOfflineQueue).toBe(true);
    expect(o.retryStrategy?.(3)).toBe(1500);
    expect(o.retryStrategy?.(50)).toBe(10_000);
  });

  it("lets tests shorten the backoff without changing its shape", () => {
    const o = redisConnectionOptions("producer", { stepMs: 20, capMs: 50 });
    expect(o.retryStrategy?.(1)).toBe(20);
    expect(o.retryStrategy?.(9)).toBe(50);
  });
});
