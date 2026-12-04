// The platform grey Google account: OAuth connect, token refresh and API
// clients. Used when neither the client nor its agency has a login of its own
// (GBP, Drive, Gmail send, GA4, Search Console, and Ads through the grey Ads
// manager account); which login is used is decided in ./client-login.ts. It never falls back to Magnet's env Google login:
// a missing or revoked grant throws PlatformConnectionError (or returns null).
import { google, type drive_v3 } from "googleapis";
import prisma from "@/lib/prisma";
import { notifyDiscord } from "@/lib/notifications/discord";
import { signOAuthState, verifyOAuthState } from "@/lib/oauth-state";
import {
  PlatformConnectionError,
  getPlatformConnection,
  markPlatformConnectionBroken,
  savePlatformConnection,
} from "./connections";

export type OAuth2Client = InstanceType<typeof google.auth.OAuth2>;

// No restricted scopes (no CASA assessment, Jom 2026-12-03): Drive is `drive.file`
// (only what the platform created), Gmail send-only. A grant made before keeps
// its broader scopes and keeps working.
export const PLATFORM_GOOGLE_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/drive.file",
  "https://www.googleapis.com/auth/business.manage",
  "https://www.googleapis.com/auth/webmasters.readonly",
  "https://www.googleapis.com/auth/analytics.readonly",
  "https://www.googleapis.com/auth/adwords",
];

const REFRESH_BUFFER_MS = 5 * 60 * 1000;
const PURPOSE = "platform-google";

/** The grey account's own OAuth client (a Google Cloud project under team.marketing). */
export function platformGoogleClient(): { id: string; secret: string } | null {
  const id = process.env.PLATFORM_GOOGLE_CLIENT_ID;
  const secret = process.env.PLATFORM_GOOGLE_CLIENT_SECRET;
  return id && secret ? { id, secret } : null;
}

/**
 * The GBP OAuth client (PLATFORM_GBP_CLIENT_*): an OAuth client in the Cloud
 * project that has Business Profile API access. Both values or nothing.
 */
export function platformGbpClient(): { id: string; secret: string } | null {
  const id = process.env.PLATFORM_GBP_CLIENT_ID;
  const secret = process.env.PLATFORM_GBP_CLIENT_SECRET;
  return id && secret ? { id, secret } : null;
}

export function platformRedirectUri(): string {
  return `${(process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/+$/, "")}/api/integrations/platform-google/callback`;
}
const redirectUri = platformRedirectUri;

export function buildPlatformGoogleAuthUrl(state: string): string {
  const client = platformGoogleClient();
  if (!client) throw new Error("The platform Google client isn't set up");
  const qs = new URLSearchParams({
    client_id: client.id,
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: PLATFORM_GOOGLE_SCOPES.join(" "),
    access_type: "offline",
    // Without this, Google omits the refresh token for an account that signed in before.
    prompt: "consent",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${qs}`;
}

/** The signed-in address, from the id_token Google returned on its own token endpoint. */
export function emailFromIdToken(idToken: string | undefined): string | null {
  const payload = idToken?.split(".")[1];
  if (!payload) return null;
  try {
    const o = JSON.parse(Buffer.from(payload, "base64url").toString()) as { email?: string; email_verified?: boolean };
    return o.email && o.email_verified !== false ? o.email.toLowerCase() : null;
  } catch {
    return null;
  }
}

export async function exchangePlatformGoogleCode(code: string): Promise<{ refreshToken: string; email: string }> {
  const client = platformGoogleClient();
  if (!client) throw new Error("The platform Google client isn't set up");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: client.id,
      client_secret: client.secret,
      code,
      grant_type: "authorization_code",
      redirect_uri: redirectUri(),
    }),
  });
  if (!res.ok) throw new Error(`Google token exchange failed (${res.status})`);
  const json = (await res.json()) as { refresh_token?: string; id_token?: string };
  if (!json.refresh_token) throw new Error("Google didn't return a refresh token");
  const email = emailFromIdToken(json.id_token);
  if (!email) throw new Error("Google didn't return the account's email");
  return { refreshToken: json.refresh_token, email };
}

/**
 * Which address may be connected. PLATFORM_GOOGLE_EMAIL pins it when set; an
 * address already connected as an agency's own Gmail or Drive login is refused,
 * so an agency's account (Magnet's included) can't become everyone's fallback.
 */
export async function platformAccountAllowed(email: string): Promise<boolean> {
  const e = email.trim().toLowerCase();
  const pinned = process.env.PLATFORM_GOOGLE_EMAIL?.trim().toLowerCase();
  if (pinned && e !== pinned) return false;
  const agencyLogins = await prisma.agencyConnection.findMany({
    where: { service: { in: ["GOOGLE_GMAIL", "GOOGLE_DRIVE"] } },
    select: { label: true },
  });
  return !agencyLogins.some((c) => (c.label ?? "").trim().toLowerCase() === e);
}

export function signPlatformGoogleState(userId: string, now = Date.now()): string {
  return signOAuthState(PURPOSE, { clientAccountId: "platform", userId }, now);
}

export function verifyPlatformGoogleState(state: string): { userId: string } | null {
  const v = verifyOAuthState(PURPOSE, state);
  return v && v.clientAccountId === "platform" ? { userId: v.userId } : null;
}

// On globalThis, like the other OAuth token caches: instrumentation and server
// actions can load separate copies of this module.
const g = globalThis as unknown as {
  platformGoogleToken?: { accessToken: string; expiresAt: number } | null;
};

export function clearPlatformGoogleCache(): void {
  g.platformGoogleToken = null;
}

/** After Google rejects a token: the next call refreshes, which notices a revoked grant. */
export const dropPlatformGoogleToken = clearPlatformGoogleCache;

export async function getPlatformGoogleToken(): Promise<string> {
  const cached = g.platformGoogleToken;
  if (cached && cached.expiresAt - REFRESH_BUFFER_MS > Date.now()) return cached.accessToken;

  const conn = await getPlatformConnection("GOOGLE");
  if (!conn) throw new PlatformConnectionError("GOOGLE");
  const client = platformGoogleClient();
  if (!client) throw new PlatformConnectionError("GOOGLE", "not set up (PLATFORM_GOOGLE_CLIENT_ID)");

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
      clearPlatformGoogleCache();
      const changed = await markPlatformConnectionBroken("GOOGLE", "Google access was revoked or expired");
      if (changed) {
        await notifyDiscord("agency-leads", {
          content:
            "The platform Google account stopped working, so GBP, Drive and email for agencies on it have stopped. Reconnect it under Settings → Agencies.",
        });
      }
      throw new PlatformConnectionError("GOOGLE", "revoked");
    }
    throw new Error(`Google token refresh failed (${res.status})`);
  }
  const json = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token || !json.expires_in) throw new Error("Google token refresh returned an invalid response");
  g.platformGoogleToken = { accessToken: json.access_token, expiresAt: Date.now() + json.expires_in * 1000 };
  return json.access_token;
}

/**
 * An OAuth2 client on the grey account, or null when it isn't connected. The
 * first token comes through getPlatformGoogleToken, so a revoked grant is
 * noticed (marked BROKEN, alerted) before any API call.
 */
export async function getPlatformGoogleAuth(): Promise<OAuth2Client | null> {
  const client = platformGoogleClient();
  const conn = await getPlatformConnection("GOOGLE");
  if (!client || !conn) return null;
  let accessToken: string;
  try {
    accessToken = await getPlatformGoogleToken();
  } catch (err) {
    if (err instanceof PlatformConnectionError) return null;
    throw err;
  }
  const auth = new google.auth.OAuth2(client.id, client.secret);
  auth.setCredentials({ access_token: accessToken, refresh_token: conn.refreshToken });
  return auth;
}

export async function getPlatformDriveClient(): Promise<drive_v3.Drive | null> {
  const auth = await getPlatformGoogleAuth();
  return auth ? google.drive({ version: "v3", auth }) : null;
}

/**
 * The grey Google Ads manager account (PlatformConnection GOOGLE_ADS). Its calls
 * run on the grey account's own grant (scope `adwords`), so only the manager
 * customer id is stored. The grey account must be connected first.
 */
export async function savePlatformAdsManager(managerCustomerId: string): Promise<void> {
  const id = managerCustomerId.replace(/\D/g, "");
  if (id.length !== 10) throw new Error("A Google Ads customer id has 10 digits");
  const conn = await getPlatformConnection("GOOGLE");
  if (!conn) throw new PlatformConnectionError("GOOGLE");
  await savePlatformConnection("GOOGLE_ADS", { managerCustomerId: id }, conn.accountEmail);
}
