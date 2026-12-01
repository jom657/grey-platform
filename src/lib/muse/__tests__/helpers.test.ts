import { generateMuseToken, hashMuseToken, readBearer, isKeyUsable, MUSE_TOKEN_PREFIX } from "../token";
import { taskStatus } from "../status";
import { stripCredentialSections, isInternalComment } from "../serializers";
import { completeBodySchema, noteBodySchema, stalledBodySchema } from "../schemas";
import { evaluateMuseWindows, checkMuseRateLimit, resetMuseRateLimitForTests } from "../rate-limit";

jest.mock("@/lib/agents/queue", () => ({
  getRedisConnection: () => {
    throw new Error("no redis in tests");
  },
}));

const req = (auth?: string) =>
  new Request("https://x.test/api/muse/v1/me", { headers: auth ? { authorization: auth } : {} });

describe("token", () => {
  it("generates a prefixed token whose hash matches", () => {
    const { token, hash, prefix } = generateMuseToken();
    expect(token.startsWith(MUSE_TOKEN_PREFIX)).toBe(true);
    expect(token.length).toBeGreaterThan(40);
    expect(hash).toBe(hashMuseToken(token));
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(token.startsWith(prefix)).toBe(true);
    expect(generateMuseToken().token).not.toBe(token);
  });

  it("reads only well-formed Bearer tokens", () => {
    expect(readBearer(req(`Bearer ${MUSE_TOKEN_PREFIX}abc`))).toBe(`${MUSE_TOKEN_PREFIX}abc`);
    expect(readBearer(req("Bearer mm_oldglobalkey"))).toBeNull();
    expect(readBearer(req())).toBeNull();
    expect(readBearer(new Request(`https://x.test/?api_key=${MUSE_TOKEN_PREFIX}abc`))).toBeNull();
  });

  it("rejects revoked and expired keys", () => {
    const now = new Date("2026-10-09T00:00:00Z");
    expect(isKeyUsable({ revokedAt: null, expiresAt: null }, now)).toBe(true);
    expect(isKeyUsable({ revokedAt: now, expiresAt: null }, now)).toBe(false);
    expect(isKeyUsable({ revokedAt: null, expiresAt: new Date(now.getTime() - 1) }, now)).toBe(false);
    expect(isKeyUsable({ revokedAt: null, expiresAt: new Date(now.getTime() + 60_000) }, now)).toBe(true);
  });
});

describe("status", () => {
  it("maps columns to todo / in_progress / done", () => {
    expect(taskStatus({ isDone: false, position: 0 }, 0)).toBe("todo");
    expect(taskStatus({ isDone: false, position: 2 }, 0)).toBe("in_progress");
    expect(taskStatus({ isDone: true, position: 3 }, 0)).toBe("done");
    // The flag decides, not the name.
    expect(taskStatus({ isDone: true, position: 0 }, 0)).toBe("done");
  });
});

describe("serializers", () => {
  it("removes credential sections entirely", () => {
    const sd = JSON.stringify({
      allLogins: [{ label: "GBP", password: "x" }],
      social: [],
      web20: [],
      socialMediaAudit: [],
      keywords: ["garage door repair"],
    });
    expect(stripCredentialSections(sd)).toEqual({ keywords: ["garage door repair"] });
    expect(stripCredentialSections("not json")).toEqual({});
    expect(stripCredentialSections(null)).toEqual({});
  });

  it("flags internal comments", () => {
    expect(isInternalComment("[internal] margin is low")).toBe(true);
    expect(isInternalComment("Uploaded the logo")).toBe(false);
  });
});

describe("schemas", () => {
  it("accepts a valid completion and defaults optional fields", () => {
    const r = completeBodySchema.parse({ summary: "Uploaded 12 photos" });
    expect(r).toEqual({ summary: "Uploaded 12 photos", files: [], notes: "" });
  });

  it("rejects http links, extra fields and oversize text", () => {
    expect(completeBodySchema.safeParse({ summary: "a", files: ["http://x.com"] }).success).toBe(false);
    expect(completeBodySchema.safeParse({ summary: "a", assigneeId: "u1" }).success).toBe(false);
    expect(noteBodySchema.safeParse({ text: "x".repeat(2001) }).success).toBe(false);
    expect(stalledBodySchema.safeParse({ reason: "  " }).success).toBe(false);
  });
});

describe("rate limit", () => {
  beforeEach(() => resetMuseRateLimitForTests());

  it("caps writes at 10 per minute", () => {
    const now = 1_000_000;
    const ten = Array.from({ length: 10 }, (_, i) => now - 50_000 + i);
    expect(evaluateMuseWindows("write", ten.slice(0, 9), now).ok).toBe(true);
    const r = evaluateMuseWindows("write", ten, now);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.retryAfterSec).toBe(10);
  });

  it("caps writes at 60 per hour", () => {
    const now = 10_000_000;
    const sixty = Array.from({ length: 60 }, (_, i) => now - 3_000_000 + i * 1000);
    expect(evaluateMuseWindows("write", sixty, now).ok).toBe(false);
  });

  it("keeps projects in separate buckets (memory fallback)", async () => {
    const now = 5_000_000;
    for (let i = 0; i < 10; i++) expect((await checkMuseRateLimit("p1", "write", now + i)).ok).toBe(true);
    expect((await checkMuseRateLimit("p1", "write", now + 20)).ok).toBe(false);
    expect((await checkMuseRateLimit("p2", "write", now + 20)).ok).toBe(true);
  });
});
