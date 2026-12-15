// One-time upload link for the team agent MCP (`PUT /api/team-mcp/upload/<token>`). Same construction
// as run-token.ts: `<base64url payload>.<base64url HMAC>`, the HMAC taken with AUTH_SECRET over a
// purpose tag and the payload, so no other signed value (agent run tokens, preview cookies) passes.
// `exp` (epoch ms) bounds when the upload may START; "once" is the row's PENDING -> UPLOADING claim.
import { createHmac, timingSafeEqual } from 'crypto'

export const UPLOAD_START_TTL_MS = 15 * 60_000

const PURPOSE = 'team-mcp-upload'

export type UploadToken = { fileId: string; agencyId: string; clientAccountId: string; exp: number }

function mac(payload: string): string | null {
  const secret = process.env.AUTH_SECRET
  if (!secret) return null
  return createHmac('sha256', secret).update(`${PURPOSE}:${payload}`).digest('base64url')
}

/** True when links can be signed (AUTH_SECRET is set). */
export function uploadsConfigured(): boolean {
  return !!process.env.AUTH_SECRET
}

/** A signed link token valid for 15 minutes, or null when AUTH_SECRET is unset. */
export function signUploadToken(p: Omit<UploadToken, 'exp'>, now: number = Date.now()): string | null {
  const payload = Buffer.from(
    JSON.stringify({ fileId: p.fileId, agencyId: p.agencyId, clientAccountId: p.clientAccountId, exp: now + UPLOAD_START_TTL_MS }),
  ).toString('base64url')
  const m = mac(payload)
  return m ? `${payload}.${m}` : null
}

const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0

/** The token's contents when the signature is ours and it hasn't expired; else null. */
export function verifyUploadToken(token: string | null | undefined, now: number = Date.now()): UploadToken | null {
  if (!token) return null
  const parts = token.split('.')
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null
  const expected = mac(parts[0])
  if (!expected) return null
  const want = Buffer.from(expected)
  const got = Buffer.from(parts[1])
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null
  try {
    const o = JSON.parse(Buffer.from(parts[0], 'base64url').toString()) as Record<string, unknown>
    if (!isId(o.fileId) || !isId(o.agencyId) || !isId(o.clientAccountId)) return null
    if (typeof o.exp !== 'number' || o.exp <= now) return null
    // Verify-side cap (60 s skew): a token signed with a longer life than we ever issue is refused.
    if (o.exp - now > UPLOAD_START_TTL_MS + 60_000) return null
    return { fileId: o.fileId, agencyId: o.agencyId, clientAccountId: o.clientAccountId, exp: o.exp }
  } catch {
    return null
  }
}
