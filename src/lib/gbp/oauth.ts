// Refresh OAuth access tokens for the Google Business Profile API.
// One agency refresh token (business.manage scope) → an access token reused
// across requests, refreshed when within 5 minutes of expiry. Mirrors
// src/lib/lsa/oauth.ts. Single-Railway-instance deploy → one token per process.

type CachedToken = { accessToken: string; expiresAt: number };
const g = globalThis as unknown as { gbpToken: CachedToken | undefined };
const REFRESH_BUFFER_MS = 5 * 60 * 1000;

export class GbpOauthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GbpOauthError";
  }
}

export function isGbpConfigured(): boolean {
  return !!(
    process.env.GOOGLE_GBP_CLIENT_ID &&
    process.env.GOOGLE_GBP_CLIENT_SECRET &&
    process.env.GOOGLE_GBP_REFRESH_TOKEN
  );
}

export async function getGbpAccessToken(): Promise<string> {
  const clientId = process.env.GOOGLE_GBP_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_GBP_CLIENT_SECRET;
  const refreshToken = process.env.GOOGLE_GBP_REFRESH_TOKEN;
  if (!clientId || !clientSecret || !refreshToken) {
    throw new GbpOauthError("Missing GOOGLE_GBP_CLIENT_ID / GOOGLE_GBP_CLIENT_SECRET / GOOGLE_GBP_REFRESH_TOKEN env vars.");
  }

  const now = Date.now();
  const cached = g.gbpToken;
  if (cached && cached.expiresAt - REFRESH_BUFFER_MS > now) return cached.accessToken;

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) {
    throw new GbpOauthError(`OAuth refresh failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  }
  const json = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token || !json.expires_in) {
    throw new GbpOauthError("OAuth refresh returned an invalid response.");
  }
  g.gbpToken = { accessToken: json.access_token, expiresAt: now + json.expires_in * 1000 };
  return json.access_token;
}
