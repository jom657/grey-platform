/**
 * @jest-environment node
 */
// Force the in-memory fallback path — the Redis import will throw on
// connect in the test env and the helper handles that by degrading.
jest.mock("@/lib/agents/queue", () => ({
  getRedisConnection: () => {
    throw new Error("redis unavailable in tests");
  },
}));

import {
  checkAndRecordRateLimit,
  resetRateLimitForTests,
} from "../agent-send-rate-limit";

const KEY = "k1";
const CLIENT_A = "clientA";
const CLIENT_B = "clientB";

beforeEach(() => resetRateLimitForTests());

describe("checkAndRecordRateLimit (in-memory fallback)", () => {
  it("allows a burst up to the minute cap", async () => {
    const now = 1_700_000_000_000;
    for (let i = 0; i < 3; i++) {
      const r = await checkAndRecordRateLimit(KEY, CLIENT_A, now + i * 1000);
      expect(r).toEqual({ ok: true });
    }
  });

  it("rejects the 4th call in the same minute with a minute retryAfter", async () => {
    const now = 1_700_000_000_000;
    await checkAndRecordRateLimit(KEY, CLIENT_A, now);
    await checkAndRecordRateLimit(KEY, CLIENT_A, now + 1000);
    await checkAndRecordRateLimit(KEY, CLIENT_A, now + 2000);
    const r = await checkAndRecordRateLimit(KEY, CLIENT_A, now + 3000);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.window).toBe("min");
      // First send was at t=0, so 60 - 3 = 57s until it leaves the window
      expect(r.retryAfterSec).toBe(57);
    }
  });

  it("isolates per client — CLIENT_B is fresh after CLIENT_A is capped", async () => {
    const now = 1_700_000_000_000;
    await checkAndRecordRateLimit(KEY, CLIENT_A, now);
    await checkAndRecordRateLimit(KEY, CLIENT_A, now + 1000);
    await checkAndRecordRateLimit(KEY, CLIENT_A, now + 2000);
    const capA = await checkAndRecordRateLimit(KEY, CLIENT_A, now + 3000);
    expect(capA.ok).toBe(false);

    const okB = await checkAndRecordRateLimit(KEY, CLIENT_B, now + 3000);
    expect(okB).toEqual({ ok: true });
  });

  it("isolates per key — a second key has its own bucket", async () => {
    const now = 1_700_000_000_000;
    await checkAndRecordRateLimit("k1", CLIENT_A, now);
    await checkAndRecordRateLimit("k1", CLIENT_A, now + 1000);
    await checkAndRecordRateLimit("k1", CLIENT_A, now + 2000);
    const capK1 = await checkAndRecordRateLimit("k1", CLIENT_A, now + 3000);
    expect(capK1.ok).toBe(false);

    const okK2 = await checkAndRecordRateLimit("k2", CLIENT_A, now + 3000);
    expect(okK2).toEqual({ ok: true });
  });

  it("recovers on the minute window edge", async () => {
    const now = 1_700_000_000_000;
    for (let i = 0; i < 3; i++) {
      await checkAndRecordRateLimit(KEY, CLIENT_A, now + i * 1000);
    }
    // 60s + 1ms after the first send: first send falls out
    const recovered = await checkAndRecordRateLimit(
      KEY,
      CLIENT_A,
      now + 60_001
    );
    expect(recovered).toEqual({ ok: true });
  });

  it("rejects the 21st call in an hour with an hour retryAfter", async () => {
    const start = 1_700_000_000_000;
    // Spread 20 calls across the first 10 minutes (well under the minute cap
    // at each moment because they're 30s apart).
    for (let i = 0; i < 20; i++) {
      const r = await checkAndRecordRateLimit(
        KEY,
        CLIENT_A,
        start + i * 30_000
      );
      expect(r).toEqual({ ok: true });
    }
    // The 21st call, 40 minutes in
    const now = start + 40 * 60_000;
    const r = await checkAndRecordRateLimit(KEY, CLIENT_A, now);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.window).toBe("hour");
      // First send was at t=0 (start), so 3600 - 2400 = 1200s until it drops
      expect(r.retryAfterSec).toBe(1200);
    }
  });
});
