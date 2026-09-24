// Refresh OAuth access tokens for the Google Local Services API.
// Reuses a single in-memory token across requests; refreshes when within
// 5 minutes of expiry. Single-Railway-instance deploy means one token per
// process is sufficient.

type CachedToken = {
  accessToken: string;
  expiresAt: number; // epoch ms
};

const globalForLsa = globalThis as unknown as {
  lsaToken: CachedToken | undefined;
};

const REFRESH_BUFFER_MS = 5 * 60 * 1000;

export class LsaOauthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LsaOauthError";
  }
}

export function isLsaConfigured(): boolean {
  // GOOGLE_ADS_DEVELOPER_TOKEN is optional — the Local Services API itself
  // doesn't require it, only the Google Ads API does. We pass it as a header
  // when present in case Google ever tightens auth.
  return !!(
    process.env.GOOGLE_ADS_CLIENT_ID &&
    process.env.GOOGLE_ADS_CLIENT_SECRET &&
    process.env.GOOGLE_ADS_REFRESH_TOKEN &&
    process.env.GOOGLE_LSA_MANAGER_CUSTOMER_ID
  );
}

/**
 * Names of the Google Ads env vars required for LSA ingestion + auto-reply that
 * are missing in THIS environment. Used to turn the silent "0 leads" no-op into
 * an actionable error (names only — never values). `GOOGLE_ADS_DEVELOPER_TOKEN`
 * is required for the write/reply path, so it's included here.
 */
export function missingLsaAdsEnvVars(): string[] {
  const required = [
    "GOOGLE_ADS_CLIENT_ID",
    "GOOGLE_ADS_CLIENT_SECRET",
    "GOOGLE_ADS_REFRESH_TOKEN",
    "GOOGLE_LSA_MANAGER_CUSTOMER_ID",
    "GOOGLE_ADS_DEVELOPER_TOKEN",
  ];
  return required.filter((k) => !process.env[k]);
}

export async function getAccessToken(): Promise<string> {
  const clientId = process.env.GOOGLE_ADS_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_ADS_CLIENT_SECRET;
  const refreshToken = process.env.GOOGLE_ADS_REFRESH_TOKEN;

  if (!clientId || !clientSecret || !refreshToken) {
    throw new LsaOauthError(
      "Missing GOOGLE_ADS_CLIENT_ID / GOOGLE_ADS_CLIENT_SECRET / GOOGLE_ADS_REFRESH_TOKEN env vars."
    );
  }

  const cached = globalForLsa.lsaToken;
  const now = Date.now();
  if (cached && cached.expiresAt - REFRESH_BUFFER_MS > now) {
    return cached.accessToken;
  }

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
    const text = await res.text();
    throw new LsaOauthError(
      `OAuth refresh failed (${res.status}): ${text.slice(0, 200)}`
    );
  }

  const json = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!json.access_token || !json.expires_in) {
    throw new LsaOauthError("OAuth refresh returned an invalid response.");
  }

  globalForLsa.lsaToken = {
    accessToken: json.access_token,
    expiresAt: now + json.expires_in * 1000,
  };
  return json.access_token;
}
