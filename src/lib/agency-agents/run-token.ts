// Short-lived token an agent run carries to the agent MCP. The value is
// `<base64url payload>.<base64url HMAC>`, the HMAC taken with AUTH_SECRET over
// the payload and a purpose tag, so it can't be replayed as another signed
// value (preview cookie, brand links). `exp` is epoch milliseconds, at most 30
// minutes out. A valid token is not enough on its own: the MCP route also
// re-checks the agency's feature flags on every request.
import { createHmac, timingSafeEqual } from "crypto";
import type { AgentAccess } from "@prisma/client";
import { AGENT_KEYS, type AgentKey } from "@/lib/agency-agents/brain-profile";

export const AGENT_RUN_TOKEN_MAX_TTL_SECONDS = 1800;

const PURPOSE = "agency-agent-run";

export type AgentRunToken = {
  agencyId: string;
  clientAccountId: string | null;
  chatId: string;
  agentKey: AgentKey;
  /** The chat's access level: what the run's tools may see, and the level of the work they make. */
  access: AgentAccess;
  exp: number;
};

function mac(payload: string): string | null {
  const secret = process.env.AUTH_SECRET;
  if (!secret) return null;
  return createHmac("sha256", secret).update(`${PURPOSE}:${payload}`).digest("base64url");
}

/** A signed token, or null when AUTH_SECRET is unset. ttlSeconds is clamped to 1..1800 (default 1800). */
export function signAgentRunToken(
  p: Omit<AgentRunToken, "exp">,
  opts: { ttlSeconds?: number; now?: number } = {},
): string | null {
  const ttl = Math.min(
    AGENT_RUN_TOKEN_MAX_TTL_SECONDS,
    Math.max(1, Math.floor(opts.ttlSeconds ?? AGENT_RUN_TOKEN_MAX_TTL_SECONDS)),
  );
  const exp = (opts.now ?? Date.now()) + ttl * 1000;
  const payload = Buffer.from(
    JSON.stringify({
      agencyId: p.agencyId,
      clientAccountId: p.clientAccountId,
      chatId: p.chatId,
      agentKey: p.agentKey,
      access: p.access,
      exp,
    }),
  ).toString("base64url");
  const m = mac(payload);
  return m ? `${payload}.${m}` : null;
}

/** The token's contents when the signature is ours and it hasn't expired; else null. */
export function verifyAgentRunToken(token: string | null | undefined, now: number = Date.now()): AgentRunToken | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const expected = mac(parts[0]);
  if (!expected) return null;
  const want = Buffer.from(expected);
  const got = Buffer.from(parts[1]);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const o = JSON.parse(Buffer.from(parts[0], "base64url").toString()) as Record<string, unknown>;
    if (typeof o.agencyId !== "string" || !o.agencyId) return null;
    if (o.clientAccountId !== null && (typeof o.clientAccountId !== "string" || !o.clientAccountId)) return null;
    if (typeof o.chatId !== "string" || !o.chatId) return null;
    if (typeof o.agentKey !== "string" || !(AGENT_KEYS as readonly string[]).includes(o.agentKey)) return null;
    // Missing only on a token signed before tokens carried the level: the agency's own, which sees less.
    const access = o.access === undefined ? "AGENCY" : o.access;
    if (access !== "AGENCY" && access !== "TEAM") return null;
    if (typeof o.exp !== "number" || o.exp <= now) return null;
    // Verify-side cap (60 s skew): a token signed with a longer life than we ever issue is refused.
    if (o.exp - now > AGENT_RUN_TOKEN_MAX_TTL_SECONDS * 1000 + 60_000) return null;
    return {
      agencyId: o.agencyId,
      clientAccountId: o.clientAccountId,
      chatId: o.chatId,
      agentKey: o.agentKey as AgentKey,
      access,
      exp: o.exp,
    };
  } catch {
    return null;
  }
}
