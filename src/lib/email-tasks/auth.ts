import crypto from "node:crypto";

export type TokenCheck =
  | { ok: true }
  | { ok: false; status: 401 | 500; reason: string };

// Constant-time bearer-token check against process.env.INBOX_API_TOKEN.
// Returns a typed result the route handler can early-return on.
export function checkInboxApiToken(req: Request): TokenCheck {
  const expected = process.env.INBOX_API_TOKEN;
  if (!expected) {
    return { ok: false, status: 500, reason: "INBOX_API_TOKEN not configured" };
  }

  const header = req.headers.get("authorization");
  if (!header || !header.toLowerCase().startsWith("bearer ")) {
    return { ok: false, status: 401, reason: "Missing bearer token" };
  }
  const provided = header.slice(7).trim();

  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, status: 401, reason: "Invalid bearer token" };
  }

  return { ok: true };
}
