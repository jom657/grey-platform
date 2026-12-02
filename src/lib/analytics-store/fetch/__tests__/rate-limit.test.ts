/**
 * @jest-environment node
 */
// Buckets are per API × credentialKey: every client on the grey account shares
// one; an agency's own login has its own. GA4 is also limited per property from
// the propertyQuota each report returns.
jest.mock("@/lib/platform/client-login", () => ({
  accessTokenOf: (l: { auth: { credentials: { access_token: string } } }) => l.auth.credentials.access_token,
}));
jest.mock("../login", () => ({ refreshFetchLogin: jest.fn(), markFetchLoginBroken: jest.fn() }));

import { Ga4QuotaExhaustedError, RateLimiter } from "../rate-limit";
import { FetchSession } from "../session";
import { googleLogin, source } from "./fixture";

function clock() {
  let now = 1_700_000_000_000;
  const sleeps: number[] = [];
  const limiter = new RateLimiter({
    now: () => now,
    sleep: async (ms) => {
      sleeps.push(ms);
      now += ms;
    },
    rates: { gsc: { perSecond: 1, burst: 1 } },
  });
  return { limiter, sleeps, advance: (ms: number) => (now += ms) };
}

it("grey-account clients share one bucket: the second client waits for the first", async () => {
  const { limiter, sleeps } = clock();
  const grey = googleLogin("t", "GREY:pc1");
  const a = new FetchSession(source("GOOGLE_GSC", "https://a.test/", { clientAccountId: "c_a", agencyId: "agency_a" }), grey, limiter);
  const b = new FetchSession(source("GOOGLE_GSC", "https://b.test/", { clientAccountId: "c_b", agencyId: "agency_b" }), grey, limiter);
  await a.call("gsc", async () => 1);
  await b.call("gsc", async () => 2);
  expect(sleeps).toEqual([1000]);
  expect(RateLimiter.bucketKey("gsc", grey.credentialKey)).toBe("gsc:GREY:pc1");
});

it("an agency's own login has its own bucket, so it doesn't wait behind the grey account", async () => {
  const { limiter, sleeps } = clock();
  await new FetchSession(source("GOOGLE_GSC", "a"), googleLogin("t", "GREY:pc1"), limiter).call("gsc", async () => 1);
  await new FetchSession(source("GOOGLE_GSC", "b"), googleLogin("t", "AGENCY:ag_b"), limiter).call("gsc", async () => 1);
  await new FetchSession(source("GOOGLE_GSC", "c"), googleLogin("t", "CLIENT:cc_c"), limiter).call("gsc", async () => 1);
  expect(sleeps).toEqual([]);
});

it("APIs don't share a bucket on one login", async () => {
  const { limiter, sleeps } = clock();
  await limiter.acquire("gsc", "GREY:pc1");
  await limiter.acquire("ga4", "GREY:pc1");
  expect(sleeps).toEqual([]);
});

it("concurrent callers on one bucket are spaced in arrival order", async () => {
  // The clock stands still while they queue (all three arrive at once).
  const sleeps: number[] = [];
  const limiter = new RateLimiter({
    now: () => 0,
    sleep: async (ms) => void sleeps.push(ms),
    rates: { gsc: { perSecond: 1, burst: 1 } },
  });
  await Promise.all([limiter.acquire("gsc", "k"), limiter.acquire("gsc", "k"), limiter.acquire("gsc", "k")]);
  expect(sleeps).toEqual([1000, 2000]);
});

it("the bucket refills over time", async () => {
  const { limiter, sleeps, advance } = clock();
  await limiter.acquire("gsc", "k");
  advance(1500);
  await limiter.acquire("gsc", "k");
  expect(sleeps).toEqual([]);
});

it("penalize pauses the bucket", async () => {
  const { limiter, sleeps } = clock();
  limiter.penalize("gsc", "k", 5000);
  await limiter.acquire("gsc", "k");
  expect(sleeps).toEqual([5000]);
});

it("backoff grows exponentially with jitter and is capped", () => {
  const lo = new RateLimiter({ random: () => 0 });
  const hi = new RateLimiter({ random: () => 1 });
  expect(lo.backoffMs(0)).toBe(500);
  expect(hi.backoffMs(0)).toBe(1000);
  expect(hi.backoffMs(3)).toBe(8000);
  expect(hi.backoffMs(20)).toBe(60_000);
});

describe("GA4 per property (returnPropertyQuota)", () => {
  it("blocks a property whose hourly tokens are nearly spent, until the next hour; other properties run", async () => {
    const { limiter } = clock();
    limiter.noteGa4Quota("111", { tokensPerHour: { remaining: 40 }, tokensPerDay: { remaining: 5000 } });
    await expect(limiter.acquireGa4Property("111")).rejects.toBeInstanceOf(Ga4QuotaExhaustedError);
    await expect(limiter.acquireGa4Property("222")).resolves.toBeUndefined();
  });

  it("a healthy quota unblocks the property", async () => {
    const { limiter, advance } = clock();
    limiter.noteGa4Quota("111", { tokensPerDay: { remaining: 10 } });
    await expect(limiter.acquireGa4Property("111")).rejects.toThrow(/daily/);
    advance(3 * 3_600_000);
    limiter.noteGa4Quota("111", { tokensPerDay: { remaining: 9000 }, tokensPerHour: { remaining: 9000 } });
    await expect(limiter.acquireGa4Property("111")).resolves.toBeUndefined();
  });

  it("the block expires by itself", async () => {
    const { limiter, advance } = clock();
    limiter.noteGa4Quota("111", { tokensPerHour: { remaining: 0 } });
    advance(3_600_001);
    await expect(limiter.acquireGa4Property("111")).resolves.toBeUndefined();
  });
});
