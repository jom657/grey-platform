/**
 * @jest-environment node
 */
// A 401 retries once on a refreshed login, then marks the login BROKEN; a 429
// backs off and retries; every call draws from the API × credentialKey bucket.
jest.mock("@/lib/platform/client-login", () => ({
  accessTokenOf: (l: { auth: { credentials: { access_token: string } } }) => l.auth.credentials.access_token,
}));
jest.mock("../login", () => ({
  refreshFetchLogin: jest.fn(),
  markFetchLoginBroken: jest.fn(),
}));

import { CallrailApiError } from "@/lib/callrail/client";
import { MetaError } from "@/lib/meta/errors";
import { markFetchLoginBroken, refreshFetchLogin } from "../login";
import { fetchDay as gscFetchDay } from "../gsc";
import { RateLimiter, rateLimiter } from "../rate-limit";
import { FetchSession, isAuthFailure } from "../session";
import { FetchHttpError, SourceAccessError } from "../types";
import { fixture, googleLogin, mockFetch, source } from "./fixture";

const refresh = refreshFetchLogin as jest.Mock;
const broken = markFetchLoginBroken as jest.Mock;
const DAY = "2026-11-30";

beforeEach(() => {
  jest.clearAllMocks();
  rateLimiter.reset();
});

it("a 401 refreshes the login once and the retry uses the fresh token", async () => {
  refresh.mockResolvedValue(googleLogin("fresh"));
  const calls = mockFetch([
    { match: (_u, b) => !(b as { dimensions?: unknown }).dimensions, status: 401, text: "{}", once: true },
    { match: (_u, b) => !(b as { dimensions?: unknown }).dimensions, json: fixture("gsc-totals") },
    { match: () => true, json: fixture("gsc-detail") },
  ]);
  const res = await gscFetchDay(source("GOOGLE_GSC", "https://x.test/"), DAY, googleLogin("stale"));
  expect(res.totals[0].clicks).toBe(412);
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(calls.map((c) => c.headers.Authorization)).toEqual(["Bearer stale", "Bearer fresh", "Bearer fresh"]);
  expect(broken).not.toHaveBeenCalled();
});

it("a 401 again after the refresh marks the login BROKEN and stops (no other login is tried)", async () => {
  const fresh = googleLogin("fresh", "AGENCY:ag1");
  refresh.mockResolvedValue(fresh);
  const brokenErr = new Error("broken");
  broken.mockResolvedValue(brokenErr);
  const calls = mockFetch([{ match: () => true, status: 401, text: '{"error":{"code":401}}' }]);
  const src = source("GOOGLE_GSC", "https://x.test/");
  await expect(gscFetchDay(src, DAY, googleLogin("stale", "AGENCY:ag1"))).rejects.toBe(brokenErr);
  expect(calls).toHaveLength(2);
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(broken).toHaveBeenCalledWith(src, fresh);
});

it("a refresh that finds the grant revoked throws its own error (the resolver marked it BROKEN)", async () => {
  const revoked = Object.assign(new Error("broken"), { code: "broken" });
  refresh.mockRejectedValue(revoked);
  mockFetch([{ match: () => true, status: 401, text: "{}" }]);
  await expect(gscFetchDay(source("GOOGLE_GSC", "https://x.test/"), DAY, googleLogin("stale"))).rejects.toBe(revoked);
  expect(broken).not.toHaveBeenCalled();
});

it("401-like errors from the reused CallRail and Meta clients count as auth failures", () => {
  expect(isAuthFailure(new CallrailApiError(401, "/a"))).toBe(true);
  expect(isAuthFailure(new MetaError("AUTH", 190, "x"))).toBe(true);
  expect(isAuthFailure(new FetchHttpError(403, "GA4", ""))).toBe(false);
  expect(isAuthFailure(new MetaError("PERMISSION", 10, "x"))).toBe(false);
});

it("a 429 backs off on the same bucket and retries", async () => {
  const sleeps: number[] = [];
  let now = 0;
  const limiter = new RateLimiter({ now: () => now, sleep: async (ms) => void (sleeps.push(ms), (now += ms)), random: () => 0.5 });
  const session = new FetchSession(source("GOOGLE_GSC", "s"), googleLogin("t"), limiter);
  let n = 0;
  const out = await session.call("gsc", async () => {
    if (n++ === 0) throw new FetchHttpError(429, "Search Console", "rate");
    return "ok";
  });
  expect(out).toBe("ok");
  expect(sleeps.some((ms) => ms >= 500)).toBe(true);
});

it("gives up after repeated 429s", async () => {
  let now = 0;
  const limiter = new RateLimiter({ now: () => now, sleep: async (ms) => void (now += ms) });
  const session = new FetchSession(source("GOOGLE_GSC", "s"), googleLogin("t"), limiter);
  const fn = jest.fn(async () => {
    throw new FetchHttpError(429, "Search Console", "rate");
  });
  await expect(session.call("gsc", fn)).rejects.toThrow(/429/);
  expect(fn).toHaveBeenCalledTimes(4);
});

it("a Google 403 on this property fails only this source at once (no refresh, no retry, nothing marked BROKEN)", async () => {
  const session = new FetchSession(source("GOOGLE_GA", "123"), googleLogin("t"));
  const fn = jest.fn(async () => {
    throw new FetchHttpError(403, "GA4", '{"error":{"code":403,"status":"PERMISSION_DENIED"}}');
  });
  await expect(session.call("ga4", fn)).rejects.toBeInstanceOf(SourceAccessError);
  expect(fn).toHaveBeenCalledTimes(1);
  expect(refresh).not.toHaveBeenCalled();
  expect(broken).not.toHaveBeenCalled();
});

it("a Google 403 that is really a rate limit (rateLimitExceeded / quota) backs off like a 429", async () => {
  let now = 0;
  const limiter = new RateLimiter({ now: () => now, sleep: async (ms) => void (now += ms), random: () => 0.5 });
  const session = new FetchSession(source("GOOGLE_GSC", "s"), googleLogin("t"), limiter);
  let n = 0;
  const out = await session.call("gsc", async () => {
    if (n++ === 0) throw new FetchHttpError(403, "Search Console", '{"error":{"errors":[{"reason":"rateLimitExceeded"}]}}');
    return "ok";
  });
  expect(out).toBe("ok");
});

it("GBP calls share one project-wide bucket; other APIs stay per credential", async () => {
  const { bucketKey } = await import("../session");
  expect(bucketKey("gbp", "GREY:pc1")).toBe(bucketKey("gbp", "AGENCY:ag1"));
  expect(bucketKey("gsc", "GREY:pc1")).not.toBe(bucketKey("gsc", "AGENCY:ag1"));
});
