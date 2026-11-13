// Connecting an agency's Google login. It uses our existing OAuth clients: an
// approved Google Cloud project serves any account that signs in, so agencies
// don't need API access of their own.
import { signOAuthState, verifyOAuthState } from "@/lib/oauth-state";

export type AgencyGoogleService = "GOOGLE_GBP" | "GOOGLE_ADS";

export function isAgencyGoogleService(v: string | null): v is AgencyGoogleService {
  return v === "GOOGLE_GBP" || v === "GOOGLE_ADS";
}

const SCOPES: Record<AgencyGoogleService, string> = {
  GOOGLE_GBP: "https://www.googleapis.com/auth/business.manage",
  GOOGLE_ADS: "https://www.googleapis.com/auth/adwords",
};
const PURPOSE = "agency-google";

/**
 * The OAuth client for an agency sign-in. GOOGLE_AGENCY_<GBP|ADS>_CLIENT_* wins when
 * both are set: a "Web application" client in the same Google Cloud project, since
 * our own client may be a Desktop one, which can't take a redirect URI. Tokens are
 * refreshed with this same client, so changing it means agencies sign in again.
 */
export function googleClientFor(service: AgencyGoogleService): { id: string; secret: string } | null {
  const key = service === "GOOGLE_GBP" ? "GBP" : "ADS";
  const agencyId = process.env[`GOOGLE_AGENCY_${key}_CLIENT_ID`];
  const agencySecret = process.env[`GOOGLE_AGENCY_${key}_CLIENT_SECRET`];
  if (agencyId && agencySecret) return { id: agencyId, secret: agencySecret };
  const id = process.env[`GOOGLE_${key}_CLIENT_ID`];
  const secret = process.env[`GOOGLE_${key}_CLIENT_SECRET`];
  return id && secret ? { id, secret } : null;
}

function redirectUri(): string {
  return `${(process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/+$/, "")}/api/integrations/google/oauth/callback`;
}

export function buildAgencyGoogleAuthUrl(service: AgencyGoogleService, state: string): string {
  const client = googleClientFor(service);
  if (!client) throw new Error(`Google sign-in isn't set up for ${service}`);
  const qs = new URLSearchParams({
    client_id: client.id,
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: SCOPES[service],
    access_type: "offline",
    // Without this, Google omits the refresh token for an account that signed in before.
    prompt: "consent",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${qs}`;
}

export async function exchangeAgencyGoogleCode(
  service: AgencyGoogleService,
  code: string,
): Promise<{ refreshToken: string; accessToken: string | null }> {
  const client = googleClientFor(service);
  if (!client) throw new Error(`Google sign-in isn't set up for ${service}`);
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
  const json = (await res.json()) as { refresh_token?: string; access_token?: string };
  if (!json.refresh_token) throw new Error("Google didn't return a refresh token");
  return { refreshToken: json.refresh_token, accessToken: json.access_token ?? null };
}

export type AgencyGoogleState = {
  agencyId: string;
  service: AgencyGoogleService;
  userId: string;
  managerCustomerId?: string;
};

export function signAgencyGoogleState(s: AgencyGoogleState, now = Date.now()): string {
  return signOAuthState(
    PURPOSE,
    {
      clientAccountId: s.agencyId,
      userId: s.userId,
      extra: { service: s.service, ...(s.managerCustomerId ? { managerCustomerId: s.managerCustomerId } : {}) },
    },
    now,
  );
}

export function verifyAgencyGoogleState(state: string): AgencyGoogleState | null {
  const v = verifyOAuthState(PURPOSE, state);
  const service = v?.extra?.service ?? null;
  if (!v || !isAgencyGoogleService(service)) return null;
  return {
    agencyId: v.clientAccountId,
    service,
    userId: v.userId,
    ...(v.extra?.managerCustomerId ? { managerCustomerId: v.extra.managerCustomerId } : {}),
  };
}
