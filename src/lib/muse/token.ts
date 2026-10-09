import { createHash, randomBytes } from "crypto";

// Muse connector keys. The full token is shown once at creation; only its
// sha256 is stored. Tokens are 32 random bytes, so a fast hash is the right
// tool (no brute-force surface) and lookup by hash is a plain unique index.

export const MUSE_TOKEN_PREFIX = "mmk_live_";
const DISPLAY_PREFIX_LEN = 13; // "mmk_live_" + 4 chars

export function hashMuseToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function generateMuseToken(): { token: string; hash: string; prefix: string } {
  const token = MUSE_TOKEN_PREFIX + randomBytes(32).toString("base64url");
  return { token, hash: hashMuseToken(token), prefix: token.slice(0, DISPLAY_PREFIX_LEN) };
}

/** Bearer header only. Query-string tokens are refused so keys never land in URL logs. */
export function readBearer(req: Request): string | null {
  const h = req.headers.get("authorization");
  if (!h || !/^Bearer\s+/i.test(h)) return null;
  const token = h.replace(/^Bearer\s+/i, "").trim();
  if (!token.startsWith(MUSE_TOKEN_PREFIX) || token.length > 200) return null;
  return token;
}

export function isKeyUsable(
  key: { revokedAt: Date | null; expiresAt: Date | null },
  now: Date = new Date()
): boolean {
  if (key.revokedAt) return false;
  if (key.expiresAt && key.expiresAt.getTime() <= now.getTime()) return false;
  return true;
}
