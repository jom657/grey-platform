// HMAC-signed OAuth `state` bound to a purpose ("meta", …), the client and the
// team member who started the connection. 10-minute lifetime. Same scheme as
// src/lib/youtube/oauth.ts, plus the purpose so one flow's state can't be
// replayed into another's callback.
import { createHmac, randomBytes, timingSafeEqual } from "crypto";

const STATE_TTL_MS = 10 * 60 * 1000;

const hmac = (payload: string) => createHmac("sha256", process.env.AUTH_SECRET ?? "").update(payload).digest("base64url");

export function signOAuthState(
  purpose: string,
  p: { clientAccountId: string; userId: string; extra?: Record<string, string> },
  now = Date.now()
): string {
  const payload = Buffer.from(
    JSON.stringify({ p: purpose, c: p.clientAccountId, u: p.userId, x: p.extra, n: randomBytes(8).toString("hex"), exp: now + STATE_TTL_MS })
  ).toString("base64url");
  return `${payload}.${hmac(payload)}`;
}

export function verifyOAuthState(
  purpose: string,
  state: string,
  now = Date.now()
): { clientAccountId: string; userId: string; extra?: Record<string, string> } | null {
  const [payload, sig] = (state ?? "").split(".");
  if (!payload || !sig || !process.env.AUTH_SECRET) return null;
  const want = Buffer.from(hmac(payload));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const o = JSON.parse(Buffer.from(payload, "base64url").toString()) as { p?: string; c?: string; u?: string; x?: Record<string, string>; exp?: number };
    if (o.p !== purpose || !o.c || !o.u || typeof o.exp !== "number" || o.exp < now) return null;
    return { clientAccountId: o.c, userId: o.u, ...(o.x ? { extra: o.x } : {}) };
  } catch {
    return null;
  }
}
