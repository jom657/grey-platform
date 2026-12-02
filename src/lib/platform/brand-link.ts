// Signed brand links for the client sign-in page (E2 review). `/client-login`
// shows an agency's brand only from a token we signed: an HMAC (AUTH_SECRET) of
// the agency id and the recipient's address, put in the welcome email's portal
// link. A bare or edited `?agency=`-style value can't make the page show
// another agency's brand (Magnet's included) or reveal which brand an id is;
// anything unsigned or invalid gets the neutral platform page.
//
// The token also proves the visitor came from that address's own email, which
// is what lets the sign-in page say "contact your agency" without becoming a
// way to check whether an address is a client.
import { createHmac, timingSafeEqual } from "crypto";

const PURPOSE = "client-login-brand";

function mac(agencyId: string, email: string): string | null {
  const secret = process.env.AUTH_SECRET;
  if (!secret) return null;
  return createHmac("sha256", secret)
    .update(`${PURPOSE}:${agencyId}:${email.trim().toLowerCase()}`)
    .digest("base64url");
}

/** `<agencyId>.<hmac>` for a link sent to `email`, or null when AUTH_SECRET is unset. */
export function signBrandToken(agencyId: string, email: string): string | null {
  const m = mac(agencyId, email);
  return m ? `${agencyId}.${m}` : null;
}

/** The agency id a token was signed for, when it was signed for this `email`; else null. */
export function verifyBrandToken(token: string | null | undefined, email: string | null | undefined): string | null {
  if (!token || !email) return null;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const agencyId = token.slice(0, dot);
  const given = Buffer.from(token.slice(dot + 1));
  const expected = mac(agencyId, email);
  if (!expected) return null;
  const want = Buffer.from(expected);
  if (given.length !== want.length || !timingSafeEqual(given, want)) return null;
  return agencyId;
}
