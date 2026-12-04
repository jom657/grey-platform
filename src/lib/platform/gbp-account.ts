// The platform GBP account (PlatformConnection GOOGLE_GBP): a `business.manage`
// grant made on the GBP OAuth client (PLATFORM_GBP_CLIENT_*, the Cloud project
// with Business Profile API access). Connected by an ADMIN on /admin/agencies.
// The grey GBP step in ./client-login.ts uses it before the platform Google
// account. Jom, 2026-12-05.
import { notifyDiscord } from "@/lib/notifications/discord";
import { signOAuthState, verifyOAuthState } from "@/lib/oauth-state";
import { PlatformConnectionError, getPlatformConnection, markPlatformConnectionBroken } from "./connections";
import { emailFromIdToken, platformGbpClient, platformRedirectUri } from "./google";

export const PLATFORM_GBP_SCOPES = ["openid", "email", "https://www.googleapis.com/auth/business.manage"];

const PURPOSE = "platform-gbp";
const REFRESH_BUFFER_MS = 5 * 60 * 1000;

export function buildPlatformGbpAuthUrl(state: string): string {
  const client = platformGbpClient();
  if (!client) throw new Error("The GBP Google client isn't set up (PLATFORM_GBP_CLIENT_*)");
  const qs = new URLSearchParams({
    client_id: client.id,
    redirect_uri: platformRedirectUri(),
    response_type: "code",
    scope: PLATFORM_GBP_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${qs}`;
}

export async function exchangePlatformGbpCode(code: string): Promise<{ refreshToken: string; email: string }> {
  const client = platformGbpClient();
  if (!client) throw new Error("The GBP Google client isn't set up (PLATFORM_GBP_CLIENT_*)");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: client.id,
      client_secret: client.secret,
      code,
      grant_type: "authorization_code",
      redirect_uri: platformRedirectUri(),
    }),
  });
  if (!res.ok) throw new Error(`Google token exchange failed (${res.status})`);
  const json = (await res.json()) as { refresh_token?: string; id_token?: string };
  if (!json.refresh_token) throw new Error("Google didn't return a refresh token");
  const email = emailFromIdToken(json.id_token);
  if (!email) throw new Error("Google didn't return the account's email");
  return { refreshToken: json.refresh_token, email };
}

export function signPlatformGbpState(userId: string, now = Date.now()): string {
  return signOAuthState(PURPOSE, { clientAccountId: "platform", userId }, now);
}

export function verifyPlatformGbpState(state: string): { userId: string } | null {
  const v = verifyOAuthState(PURPOSE, state);
  return v && v.clientAccountId === "platform" ? { userId: v.userId } : null;
}

const g = globalThis as unknown as {
  platformGbpToken?: { accessToken: string; expiresAt: number } | null;
};

export function clearPlatformGbpCache(): void {
  g.platformGbpToken = null;
}

/** After Google rejects a token: the next call refreshes, which notices a revoked grant. */
export const dropPlatformGbpToken = clearPlatformGbpCache;

export async function getPlatformGbpToken(): Promise<string> {
  const cached = g.platformGbpToken;
  if (cached && cached.expiresAt - REFRESH_BUFFER_MS > Date.now()) return cached.accessToken;

  const conn = await getPlatformConnection("GOOGLE_GBP");
  if (!conn) throw new PlatformConnectionError("GOOGLE_GBP");
  const client = platformGbpClient();
  if (!client) throw new PlatformConnectionError("GOOGLE_GBP", "not set up (PLATFORM_GBP_CLIENT_ID)");

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: client.id,
      client_secret: client.secret,
      refresh_token: conn.refreshToken,
      grant_type: "refresh_token",
    }),
  });
  if (!res.ok) {
    const body = await res.text();
    if (body.includes("invalid_grant")) {
      clearPlatformGbpCache();
      const changed = await markPlatformConnectionBroken("GOOGLE_GBP", "Google access was revoked or expired");
      if (changed) {
        await notifyDiscord("agency-leads", {
          content:
            "The platform GBP account stopped working, so GBP for agencies on it has stopped. Reconnect it under Settings → Agencies.",
        });
      }
      throw new PlatformConnectionError("GOOGLE_GBP", "revoked");
    }
    throw new Error(`Google token refresh failed (${res.status})`);
  }
  const json = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token || !json.expires_in) throw new Error("Google token refresh returned an invalid response");
  g.platformGbpToken = { accessToken: json.access_token, expiresAt: Date.now() + json.expires_in * 1000 };
  return json.access_token;
}
