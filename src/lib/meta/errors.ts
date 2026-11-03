// Every Meta (Facebook / Instagram Graph API) failure becomes one of four kinds
// with fixed, friendly text. AUTH means the stored token no longer works, so the
// caller marks the connection "Reconnect Facebook".

export const META_BROKEN = "Reconnect Facebook";
export const META_LIMIT_MESSAGE = "Meta's posting limit is reached. Try again tomorrow.";
export const META_PERMISSION_MESSAGE = "MagnetOS lost permission to post on this Page. Reconnect Facebook";

export type MetaErrorKind = "AUTH" | "LIMIT" | "PERMISSION" | "OTHER";

export class MetaError extends Error {
  constructor(
    public kind: MetaErrorKind,
    public code: number | null,
    message: string
  ) {
    super(message);
    this.name = "MetaError";
  }
}

const LIMIT_CODES = new Set([4, 17, 32, 613]);

export function metaErrorFrom(status: number, body: unknown): MetaError {
  const err = (body as { error?: { code?: unknown; message?: unknown } } | null)?.error;
  const code = typeof err?.code === "number" ? err.code : null;
  const message = typeof err?.message === "string" ? err.message : "";
  if (code === 190 || code === 102) return new MetaError("AUTH", code, META_BROKEN);
  if (code !== null && LIMIT_CODES.has(code)) return new MetaError("LIMIT", code, META_LIMIT_MESSAGE);
  if (code === 10 || (code !== null && code >= 200 && code <= 299)) return new MetaError("PERMISSION", code, META_PERMISSION_MESSAGE);
  const text = message || `request failed (${status})`;
  return new MetaError("OTHER", code, `Facebook said: ${text}`.slice(0, 200));
}
