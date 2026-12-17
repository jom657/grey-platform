// Signed run tokens for the agent MCP: HMAC (AUTH_SECRET, purpose tag) of the
// run's scope. Tampered, expired, foreign-purpose or unknown-agent values verify to null.
import { createHmac } from "crypto";
import {
  AGENT_RUN_TOKEN_MAX_TTL_SECONDS,
  signAgentRunToken,
  verifyAgentRunToken,
} from "@/lib/agency-agents/run-token";

const NOW = 1_800_000_000_000;
const base = { agencyId: "agA", clientAccountId: "c1", chatId: "chat1", agentKey: "assistant" as const, access: "AGENCY" as const };

/** A correctly signed token with any payload, whatever signAgentRunToken would allow. */
function signRaw(payload: object): string {
  const p = Buffer.from(JSON.stringify({ exp: NOW + 1000, ...payload })).toString("base64url");
  return `${p}.${createHmac("sha256", "test-secret").update(`agency-agent-run:${p}`).digest("base64url")}`;
}

beforeEach(() => {
  process.env.AUTH_SECRET = "test-secret";
});

it("round-trips a client-level and an agency-level token", () => {
  const t1 = signAgentRunToken(base, { now: NOW })!;
  expect(verifyAgentRunToken(t1, NOW)).toEqual({ ...base, exp: NOW + 1_800_000 });
  const agencyLevel = { ...base, clientAccountId: null };
  const t2 = signAgentRunToken(agencyLevel, { now: NOW })!;
  expect(verifyAgentRunToken(t2, NOW)).toEqual({ ...agencyLevel, exp: NOW + 1_800_000 });
});

it("rejects a tampered payload", () => {
  const t = signAgentRunToken(base, { now: NOW })!;
  const sig = t.split(".")[1];
  const forged = Buffer.from(JSON.stringify({ ...base, agencyId: "agB", exp: NOW + 1_800_000 })).toString("base64url");
  expect(verifyAgentRunToken(`${forged}.${sig}`, NOW)).toBeNull();
});

it("rejects an expired token", () => {
  const t = signAgentRunToken(base, { now: NOW, ttlSeconds: 60 })!;
  expect(verifyAgentRunToken(t, NOW + 59_000)).not.toBeNull();
  expect(verifyAgentRunToken(t, NOW + 60_000)).toBeNull();
});

it("rejects a token signed for a different purpose", () => {
  const payload = Buffer.from(JSON.stringify({ ...base, exp: NOW + 1000 })).toString("base64url");
  const sig = createHmac("sha256", "test-secret").update(`other-purpose:${payload}`).digest("base64url");
  expect(verifyAgentRunToken(`${payload}.${sig}`, NOW)).toBeNull();
});

it("rejects an unknown agentKey", () => {
  expect(verifyAgentRunToken(signRaw({ ...base, agentKey: "hacker" }), NOW)).toBeNull();
});

it("carries the access level", () => {
  const t = signAgentRunToken({ ...base, access: "TEAM" }, { now: NOW })!;
  expect(verifyAgentRunToken(t, NOW)).toEqual({ ...base, access: "TEAM", exp: NOW + 1_800_000 });
});

it("a token without access, in flight during the deploy, counts as AGENCY", () => {
  const { access: _access, ...old } = base;
  void _access;
  expect(verifyAgentRunToken(signRaw({ ...old, agentKey: "seo" }), NOW)).toEqual({ ...old, agentKey: "seo", access: "AGENCY", exp: NOW + 1000 });
});

it.each(["ADMIN", "team", "", null, 1, ["TEAM"]])("refuses a token with access %p", (access) => {
  expect(verifyAgentRunToken(signRaw({ ...base, access }), NOW)).toBeNull();
});

it("clamps ttl to 30 minutes", () => {
  expect(AGENT_RUN_TOKEN_MAX_TTL_SECONDS).toBe(1800);
  const t = signAgentRunToken(base, { now: NOW, ttlSeconds: 99999 })!;
  expect(verifyAgentRunToken(t, NOW)!.exp - NOW).toBe(1_800_000);
  const t0 = signAgentRunToken(base, { now: NOW, ttlSeconds: 0 })!;
  expect(verifyAgentRunToken(t0, NOW)!.exp - NOW).toBe(1000);
});

it("returns null without AUTH_SECRET", () => {
  const t = signAgentRunToken(base, { now: NOW })!;
  delete process.env.AUTH_SECRET;
  expect(signAgentRunToken(base, { now: NOW })).toBeNull();
  expect(verifyAgentRunToken(t, NOW)).toBeNull();
});

it("rejects a correctly signed token whose exp is over 30 minutes plus skew out", () => {
  const sign = (exp: number) => signRaw({ ...base, exp });
  expect(verifyAgentRunToken(sign(NOW + 2 * 3_600_000), NOW)).toBeNull();
  expect(verifyAgentRunToken(sign(NOW + 1_800_000 + 60_000), NOW)).not.toBeNull();
  expect(verifyAgentRunToken(sign(NOW + 1_800_000 + 60_001), NOW)).toBeNull();
});
