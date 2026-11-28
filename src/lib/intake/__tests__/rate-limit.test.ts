const getRedisConnection = jest.fn(() => {
  throw new Error("no redis in tests");
});
jest.mock("@/lib/agents/queue", () => ({ getRedisConnection }));

import { checkIntakeRateLimit, resetIntakeRateLimitForTests } from "@/lib/intake/rate-limit";

beforeEach(() => {
  resetIntakeRateLimitForTests();
  delete process.env.REDIS_URL;
  getRedisConnection.mockClear();
});

it("doesn't try Redis when REDIS_URL is unset (no reconnect noise in dev)", async () => {
  await checkIntakeRateLimit("link:x", "1.1.1.1");
  expect(getRedisConnection).not.toHaveBeenCalled();
});

it("allows 5 submissions per hour per link, then refuses", async () => {
  const now = 1_000_000;
  for (let i = 0; i < 5; i++) await expect(checkIntakeRateLimit("link:abc", "", now + i)).resolves.toEqual({ ok: true });
  await expect(checkIntakeRateLimit("link:abc", "", now + 10)).resolves.toEqual({ ok: false });
  await expect(checkIntakeRateLimit("link:abc", "", now + 60 * 60 * 1000 + 20)).resolves.toEqual({ ok: true });
});

it("allows 20 per day per IP across links", async () => {
  const now = 5_000_000;
  for (let i = 0; i < 20; i++) await expect(checkIntakeRateLimit(`link:${i}`, "1.2.3.4", now + i)).resolves.toEqual({ ok: true });
  await expect(checkIntakeRateLimit("link:new", "1.2.3.4", now + 30)).resolves.toEqual({ ok: false });
});
