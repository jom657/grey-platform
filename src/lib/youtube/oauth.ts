// OAuth for uploading to a client's YouTube channel. The team signs in with the
// Google account that manages the channel (Google asks which channel / Brand
// Account); the refresh token is stored encrypted per client (connection.ts).
// Separate Google OAuth client from GBP / Gmail so YouTube's API audit covers one
// small app. Access tokens are cached per connection, like src/lib/gbp/oauth.ts.
import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import { decryptKey } from "@/lib/agents/security/crypto";

export const YOUTUBE_SCOPES = ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube.readonly"];
const STATE_TTL_MS = 10 * 60 * 1000;
const REFRESH_BUFFER_MS = 5 * 60 * 1000;
const TOKEN_URL = "https://oauth2.googleapis.com/token";

export class YoutubeAuthError extends Error {
  constructor(
    public code: "NOT_CONFIGURED" | "INVALID_GRANT" | "FAILED",
    message: string
  ) {
    super(message);
    this.name = "YoutubeAuthError";
  }
}

export function isYoutubeUploadConfigured(): boolean {
  return !!(process.env.PLATFORM_YOUTUBE_CLIENT_ID && process.env.PLATFORM_YOUTUBE_CLIENT_SECRET);
}

function creds() {
  const id = process.env.PLATFORM_YOUTUBE_CLIENT_ID;
  const secret = process.env.PLATFORM_YOUTUBE_CLIENT_SECRET;
  if (!id || !secret) throw new YoutubeAuthError("NOT_CONFIGURED", "YouTube isn't set up yet");
  return { id, secret };
}

export function redirectUri(): string {
  return `${(process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/+$/, "")}/api/integrations/youtube/oauth/callback`;
}

const hmac = (payload: string) => createHmac("sha256", process.env.AUTH_SECRET ?? "").update(payload).digest("base64url");

/** `base64url(JSON).hmac`: binds the callback to the client and the team member who started it. */
export function signState(p: { clientAccountId: string; userId: string }, now = Date.now()): string {
  const payload = Buffer.from(
    JSON.stringify({ c: p.clientAccountId, u: p.userId, n: randomBytes(8).toString("hex"), exp: now + STATE_TTL_MS })
  ).toString("base64url");
  return `${payload}.${hmac(payload)}`;
}

export function verifyState(state: string, now = Date.now()): { clientAccountId: string; userId: string } | null {
  const [payload, sig] = (state ?? "").split(".");
  if (!payload || !sig || !process.env.AUTH_SECRET) return null;
  const want = Buffer.from(hmac(payload));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const o = JSON.parse(Buffer.from(payload, "base64url").toString()) as { c?: string; u?: string; exp?: number };
    if (!o.c || !o.u || typeof o.exp !== "number" || o.exp < now) return null;
    return { clientAccountId: o.c, userId: o.u };
  } catch {
    return null;
  }
}

export function buildAuthUrl(state: string): string {
  const qs = new URLSearchParams({
    client_id: creds().id,
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: YOUTUBE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${qs}`;
}

async function tokenCall(params: Record<string, string>) {
  const { id, secret } = creds();
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: id, client_secret: secret, ...params }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  if (!res.ok) {
    if (body.error === "invalid_grant") throw new YoutubeAuthError("INVALID_GRANT", "Reconnect YouTube");
    throw new YoutubeAuthError("FAILED", `Google sign-in failed (${res.status}): ${body.error_description ?? body.error ?? ""}`.trim());
  }
  return body;
}

export async function exchangeCode(code: string): Promise<{ refreshToken: string; accessToken: string; expiresIn: number }> {
  const b = await tokenCall({ code, grant_type: "authorization_code", redirect_uri: redirectUri() });
  if (!b.refresh_token || !b.access_token)
    throw new YoutubeAuthError("FAILED", "Google didn't return a refresh token. Remove this app from the account's third-party access and connect again.");
  return { refreshToken: b.refresh_token, accessToken: b.access_token, expiresIn: b.expires_in ?? 3600 };
}

const g = globalThis as unknown as { ytTokens?: Map<string, { token: string; expiresAt: number }> };
const cache = (g.ytTokens ??= new Map());

export async function getAccessToken(connectionId: string, refreshTokenEnc: string): Promise<string> {
  const now = Date.now();
  const hit = cache.get(connectionId);
  if (hit && hit.expiresAt - REFRESH_BUFFER_MS > now) return hit.token;
  const b = await tokenCall({ refresh_token: decryptKey(refreshTokenEnc), grant_type: "refresh_token" });
  if (!b.access_token) throw new YoutubeAuthError("FAILED", "Google returned no access token");
  cache.set(connectionId, { token: b.access_token, expiresAt: now + (b.expires_in ?? 3600) * 1000 });
  return b.access_token;
}

export function forgetAccessToken(connectionId: string): void {
  cache.delete(connectionId);
}

/** Best effort: a failed revoke never blocks a disconnect. */
export async function revokeToken(token: string): Promise<void> {
  try {
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: "POST" });
  } catch {
    // ignore
  }
}
