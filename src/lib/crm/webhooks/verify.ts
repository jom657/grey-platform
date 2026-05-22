// HighLevel webhook signature verification.
//
// Every inbound POST to /api/integrations/crm/webhooks carries an HMAC
// signature in the request headers. We compute the same HMAC over the
// raw request body using GHL_WEBHOOK_SECRET and compare in constant
// time. A mismatch → 401, full stop.
//
// HighLevel's header naming has drifted between API versions; we accept
// any of the documented variants. Same for the signature encoding
// (hex vs. base64) — we try both.

import { createHmac, timingSafeEqual } from "crypto";

/** Canonical header names HighLevel has used for the signature.
 *  When they introduce a new one, add it here — we don't need to
 *  bother callers with which version they're getting. */
const SIGNATURE_HEADERS = [
  "x-wh-signature",
  "x-hl-signature",
  "x-leadconnector-signature",
  "x-ghl-signature",
];

/**
 * True when the request body matches the supplied HMAC signature.
 * Returns false for ALL failure modes — missing header, missing
 * secret, encoding mismatch, length mismatch, computed vs received
 * mismatch — so the caller can reject with a single 401 without
 * leaking which check failed.
 *
 * Caller responsibility: pass the RAW body text (not parsed JSON).
 * `req.json()` consumes the body irreversibly; use `req.text()` then
 * JSON.parse separately so we can both verify and dispatch.
 */
export function verifyWebhookSignature(
  rawBody: string,
  headers: Headers
): boolean {
  const secret = process.env.GHL_WEBHOOK_SECRET;
  if (!secret) {
    console.warn(
      "[crm-webhook] GHL_WEBHOOK_SECRET is not set — rejecting all webhooks"
    );
    return false;
  }

  const received = findSignature(headers);
  if (!received) return false;

  // Compute HMAC-SHA256 of the body. The wire encoding varies — we
  // generate both hex + base64 and accept whichever matches. Node's
  // Hmac is single-use (calling digest() invalidates it), so we run
  // two passes with separate instances.
  const expectedHex = createHmac("sha256", secret)
    .update(rawBody, "utf8")
    .digest("hex");
  const expectedB64 = createHmac("sha256", secret)
    .update(rawBody, "utf8")
    .digest("base64");

  // Strip a leading "sha256=" prefix if HighLevel formatted it that
  // way (Stripe/GitHub style — they sometimes mimic it).
  const cleaned = received.startsWith("sha256=") ? received.slice(7) : received;

  return safeEqual(cleaned, expectedHex) || safeEqual(cleaned, expectedB64);
}

/** Case-insensitive lookup across the known signature headers. */
function findSignature(headers: Headers): string | null {
  for (const name of SIGNATURE_HEADERS) {
    const v = headers.get(name);
    if (v) return v.trim();
  }
  return null;
}

/** timingSafeEqual on two strings, gracefully handling length mismatch
 *  (which would otherwise throw rather than just return false). */
function safeEqual(a: string, b: string): boolean {
  const aBuf = Buffer.from(a);
  const bBuf = Buffer.from(b);
  if (aBuf.length !== bBuf.length) return false;
  try {
    return timingSafeEqual(aBuf, bBuf);
  } catch {
    return false;
  }
}
