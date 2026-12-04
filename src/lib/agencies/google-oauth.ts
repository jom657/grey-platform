// Connecting a Google login: an agency's (every agency, Magnet included) or one
// client's own, through a per-client sign-in link (Task B4). Every Google sign-in
// uses the platform's one neutral OAuth client (PLATFORM_GOOGLE_CLIENT_*), so the
// consent screen shows the platform's name, never Magnet's. There is no
// server-setting Google login (Task B0). A grant made on any other OAuth client
// (Magnet's old ones, or before B4 recorded the client) is "reconnect needed":
// shown on the cards and refused by the resolver (googleReconnectNeeded).
import { signOAuthState, verifyOAuthState } from "@/lib/oauth-state";
import { emailFromIdToken, platformGoogleClient } from "@/lib/platform/google";
import { isClientGoogleService, type ClientGoogleService } from "./constants";

export const AGENCY_GOOGLE_SERVICES = ["GOOGLE_GBP", "GOOGLE_ADS", "GOOGLE_GMAIL", "GOOGLE_DRIVE"] as const;
export type AgencyGoogleService = (typeof AGENCY_GOOGLE_SERVICES)[number];

export function isAgencyGoogleService(v: string | null): v is AgencyGoogleService {
  return (AGENCY_GOOGLE_SERVICES as readonly string[]).includes(v ?? "");
}

export { agencyMayConnect } from "./constants";

/** Whether a Google grant was made on the platform OAuth client (unset platform client: never). */
export function isPlatformGrant(oauthClientId: string | null | undefined): boolean {
  const platform = platformGoogleClient();
  return !!platform && !!oauthClientId && oauthClientId === platform.id;
}

/**
 * A Google login (GOOGLE_* service) whose grant wasn't made on the platform
 * client: it must be reconnected, and nothing may use it meanwhile. Non-Google
 * services are never flagged here (Meta and YouTube are Task F1).
 */
export function googleReconnectNeeded(service: string, oauthClientId: string | null | undefined): boolean {
  return service.startsWith("GOOGLE_") && !isPlatformGrant(oauthClientId);
}

/**
 * Gmail and Drive also ask for the address, so the sender knows who it sends as.
 * No restricted scopes, so Google's verification needs no CASA assessment (Jom,
 * 2026-12-03): Gmail is send-only (no `gmail.readonly`: email-reply drafts can't
 * read the thread, see src/lib/email-replies/gmail.ts), and Drive is `drive.file`
 * (only files and folders the platform created; see src/lib/google-drive.ts).
 * Grants made earlier with the broad scopes keep working; only new sign-ins narrow.
 */
const SCOPES: Record<AgencyGoogleService, string> = {
  GOOGLE_GBP: "https://www.googleapis.com/auth/business.manage",
  GOOGLE_ADS: "https://www.googleapis.com/auth/adwords",
  GOOGLE_GMAIL: "openid email https://www.googleapis.com/auth/gmail.send",
  GOOGLE_DRIVE: "openid email https://www.googleapis.com/auth/drive.file",
};
const PURPOSE = "agency-google";

/**
 * The OAuth client for an agency sign-in and its token refreshes: the platform's
 * own client. Null when it isn't set up (sign-in refused).
 */
export function googleClientFor(service: AgencyGoogleService): { id: string; secret: string } | null {
  void service; // one client for every service; kept so callers name what they sign in to
  return platformGoogleClient();
}

/** A client's own login: read access for the service, plus the address it signed in as. */
const CLIENT_SCOPES: Record<ClientGoogleService, string> = {
  GOOGLE_GBP: "openid email https://www.googleapis.com/auth/business.manage",
  GOOGLE_ADS: "openid email https://www.googleapis.com/auth/adwords",
  GOOGLE_GA: "openid email https://www.googleapis.com/auth/analytics.readonly",
  GOOGLE_GSC: "openid email https://www.googleapis.com/auth/webmasters.readonly",
};

/**
 * One grant for an agency "reporting login": GBP, Ads, GA and GSC read scopes
 * (the union of CLIENT_SCOPES, each scope once) plus the address it signed in as.
 */
export const REPORTING_SCOPES: string = [
  ...new Set(Object.values(CLIENT_SCOPES).flatMap((s) => s.split(" "))),
].join(" ");

function redirectUri(): string {
  return `${(process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/+$/, "")}/api/integrations/google/oauth/callback`;
}

export function buildAgencyGoogleAuthUrl(service: AgencyGoogleService, state: string): string {
  return authUrl(SCOPES[service], state);
}

export function buildClientGoogleAuthUrl(service: ClientGoogleService, state: string): string {
  return authUrl(CLIENT_SCOPES[service], state);
}

export function buildReportingLoginAuthUrl(state: string): string {
  return authUrl(REPORTING_SCOPES, state);
}

function authUrl(scope: string, state: string): string {
  const client = platformGoogleClient();
  if (!client) throw new Error("Google sign-in isn't set up (PLATFORM_GOOGLE_CLIENT_*)");
  const qs = new URLSearchParams({
    client_id: client.id,
    redirect_uri: redirectUri(),
    response_type: "code",
    scope,
    access_type: "offline",
    // Without this, Google omits the refresh token for an account that signed in before.
    prompt: "consent",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${qs}`;
}

export type GoogleGrant = {
  refreshToken: string;
  accessToken: string | null;
  email: string | null;
  /** The OAuth client the grant was made on (always the platform client). */
  oauthClientId: string;
};

/** Code → grant, on the platform client (agency and client sign-ins alike). */
export async function exchangeAgencyGoogleCode(service: AgencyGoogleService, code: string): Promise<GoogleGrant> {
  void service;
  return exchangeGoogleCode(code);
}

export async function exchangeGoogleCode(code: string): Promise<GoogleGrant> {
  const client = platformGoogleClient();
  if (!client) throw new Error("Google sign-in isn't set up (PLATFORM_GOOGLE_CLIENT_*)");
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
  const json = (await res.json()) as { refresh_token?: string; access_token?: string; id_token?: string };
  if (!json.refresh_token) throw new Error("Google didn't return a refresh token");
  return {
    refreshToken: json.refresh_token,
    accessToken: json.access_token ?? null,
    email: emailFromIdToken(json.id_token),
    oauthClientId: client.id,
  };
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

// Per-client sign-in links. The state is bound to the link: it names the link id,
// the client and the service, and the callback checks all three against the
// stored (still open) link, so a state can't be pointed at another client.
const CLIENT_PURPOSE = "client-google";

export type ClientGoogleState = { clientAccountId: string; service: ClientGoogleService; linkId: string };

export function signClientGoogleState(s: ClientGoogleState, now = Date.now()): string {
  return signOAuthState(
    CLIENT_PURPOSE,
    { clientAccountId: s.clientAccountId, userId: `link:${s.linkId}`, extra: { service: s.service } },
    now,
  );
}

export function verifyClientGoogleState(state: string): ClientGoogleState | null {
  const v = verifyOAuthState(CLIENT_PURPOSE, state);
  const service = v?.extra?.service ?? null;
  if (!v || !isClientGoogleService(service) || !v.userId.startsWith("link:")) return null;
  return { clientAccountId: v.clientAccountId, service, linkId: v.userId.slice("link:".length) };
}

// Agency reporting logins (spec §5.3): started by the agency's own staff (portal)
// or the team (admin). The state names the agency, who started it, and which
// page to return to; the callback re-checks the signed-in user against it.
const REPORTING_PURPOSE = "agency-reporting-login";

export type ReportingLoginState = { agencyId: string; userId: string; host: "portal" | "admin" };

export function signReportingLoginState(s: ReportingLoginState, now = Date.now()): string {
  return signOAuthState(REPORTING_PURPOSE, { clientAccountId: s.agencyId, userId: s.userId, extra: { host: s.host } }, now);
}

export function verifyReportingLoginState(state: string): ReportingLoginState | null {
  const v = verifyOAuthState(REPORTING_PURPOSE, state);
  const host = v?.extra?.host;
  if (!v || (host !== "portal" && host !== "admin")) return null;
  return { agencyId: v.clientAccountId, userId: v.userId, host };
}
