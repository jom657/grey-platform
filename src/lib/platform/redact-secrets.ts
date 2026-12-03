// No imports on purpose: scripts use this in their last-resort error handler,
// before (or without) loading the app modules.

/**
 * Masks anything that could be a credential before it is printed: bearer and
 * Google OAuth tokens, refresh tokens, API keys, key/token/secret parameters,
 * and long opaque strings.
 */
export function redactSecrets(text: string): string {
  return text
    .replace(/\bBearer\s+[^\s"',]+/gi, "Bearer [redacted]")
    .replace(/\bya29\.[\w.-]+/g, "[redacted]")
    .replace(/\b1\/\/[\w.-]+/g, "[redacted]")
    .replace(/\bAIza[\w-]{20,}/g, "[redacted]")
    .replace(/\bsk-[\w-]{10,}/g, "[redacted]")
    .replace(/((?:access_token|refresh_token|id_token|client_secret|api_key|apikey|key|token|secret|password)["']?\s*[:=]\s*["']?)[^\s"'&,]+/gi, "$1[redacted]")
    .replace(/[A-Za-z0-9_\-+/=.]{40,}/g, "[redacted]");
}
