// "Preview as agency" cookie (platform ADMIN only). The value is
// `<base64url payload>.<base64url HMAC>`, the HMAC taken with AUTH_SECRET over
// the payload and a purpose tag, so it can't be replayed as another signed
// value (brand links, OAuth state). Payload: agency, admin, expiry (60 min).
// Verifying it is not enough on its own: portalAuth() also checks the session
// is that same admin and still an active ADMIN.
import { createHmac, timingSafeEqual } from "crypto";

export const PREVIEW_COOKIE = "agency_preview";
export const PREVIEW_TTL_SECONDS = 60 * 60;
/** The cookie is sent only to the portal (where it is read) and its actions. */
export const PREVIEW_COOKIE_PATH = "/portal";

const PURPOSE = "agency-preview";

export type PreviewToken = { agencyId: string; adminUserId: string; exp: number };

function mac(payload: string): string | null {
  const secret = process.env.AUTH_SECRET;
  if (!secret) return null;
  return createHmac("sha256", secret).update(`${PURPOSE}:${payload}`).digest("base64url");
}

/** A signed cookie value, or null when AUTH_SECRET is unset. */
export function signPreviewToken(p: { agencyId: string; adminUserId: string }, now = Date.now()): string | null {
  const payload = Buffer.from(
    JSON.stringify({ a: p.agencyId, u: p.adminUserId, exp: now + PREVIEW_TTL_SECONDS * 1000 }),
  ).toString("base64url");
  const m = mac(payload);
  return m ? `${payload}.${m}` : null;
}

/**
 * The token's contents when the signature is ours and it hasn't expired; else
 * null. `allowExpired` is only for logging a stop after the hour ran out.
 */
export function verifyPreviewToken(
  token: string | null | undefined,
  opts: { now?: number; allowExpired?: boolean } = {},
): PreviewToken | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const expected = mac(parts[0]);
  if (!expected) return null;
  const want = Buffer.from(expected);
  const got = Buffer.from(parts[1]);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const o = JSON.parse(Buffer.from(parts[0], "base64url").toString()) as { a?: unknown; u?: unknown; exp?: unknown };
    if (typeof o.a !== "string" || !o.a || typeof o.u !== "string" || !o.u || typeof o.exp !== "number") return null;
    if (!opts.allowExpired && o.exp <= (opts.now ?? Date.now())) return null;
    return { agencyId: o.a, adminUserId: o.u, exp: o.exp };
  } catch {
    return null;
  }
}
