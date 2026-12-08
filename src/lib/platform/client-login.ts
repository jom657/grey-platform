// The one login resolver for Google work (parity spec §6.1). For a client and
// service it walks:
//   an agency reporting login (ClientDataSource.agencyLoginId) alone if set, else
//   pinned choice (ClientDataSource.pinned) if set, else
//   the client's own login (ClientConnection) → its agency's own login
//   (AgencyConnection) → the platform grey account (PlatformConnection) →
//   not_connected.
// A BROKEN entry stops the walk (never a silent drop to the next login), and an
// agency's client only ever reaches its own agency's row. There is no house
// branch and no server-setting login: Magnet is walked like every agency.
//
// Agency-level work (no client: Gmail, Drive, team-wide GBP listings) runs the
// same walk without the client step, through resolveAgencyGoogle in
// src/lib/agencies/google.ts. There is no second copy of the order.
import { google } from "googleapis";
import prisma from "@/lib/prisma";
import { decryptKey } from "@/lib/agents/security/crypto";
import { notifyDiscord } from "@/lib/notifications/discord";
import { AgencyConnectionError, getConnectionSecrets, markConnectionBroken } from "@/lib/agencies/connections";
import type { AgencyService, ClientGoogleService } from "@/lib/agencies/constants";
import { agencyHasFeature } from "@/lib/agencies/features";
import {
  googleClientFor,
  googleReconnectNeeded,
  isPlatformGrant,
  oauthClientFor,
  type AgencyGoogleService,
} from "@/lib/agencies/google-oauth";
import { PlatformConnectionError, platformConnectionState } from "./connections";
import { dropPlatformGbpToken, getPlatformGbpToken } from "./gbp-account";
import { dropPlatformGoogleToken, getPlatformGoogleToken, platformGbpClient, type OAuth2Client } from "./google";

/** Per-client Google services (ClientConnection / ClientDataSource.service). */
export { CLIENT_GOOGLE_SERVICES } from "@/lib/agencies/constants";
export type GoogleService = ClientGoogleService;
/** Everything the walk resolves: client services plus agency-only Gmail and Drive. */
export type LoginService = GoogleService | AgencyGoogleService;

export type LoginKind = "CLIENT" | "AGENCY" | "GREY";
const KINDS: readonly LoginKind[] = ["CLIENT", "AGENCY", "GREY"];

export type ClientLoginErrorCode = "not_connected" | "broken" | "feature_off";

export class ClientLoginError extends Error {
  constructor(
    public code: ClientLoginErrorCode,
    public service: LoginService,
    /** The step the walk stopped at (null: before the walk, e.g. feature off). */
    public step: LoginKind | null = null,
  ) {
    super(`No usable ${service} login (${code})`);
    this.name = "ClientLoginError";
  }
}

export type ResolvedLogin = {
  kind: LoginKind;
  auth: OAuth2Client;
  /**
   * Ads only: PLATFORM_GOOGLE_ADS_DEVELOPER_TOKEN when set. Optional since Google moved
   * Ads API access to the Cloud project (Sept 2026); absent means no header is sent.
   */
  developerToken?: string;
  /** Ads only: the manager account for the `login-customer-id` header (none for a client's own login). */
  managerCustomerId?: string;
  /** `<kind>:<connection row id>`: the Google user behind the login, for rate limiting. Never a token. */
  credentialKey: string;
};

/**
 * Services gated by an agency feature. GA and Search Console serve only
 * analytics, so they need `tool:analytics` (parity spec §6.4). GBP and Ads also
 * feed analytics; the fetchers check `tool:analytics` for those on top of this
 * (src/lib/analytics-store/fetch/login.ts), so GBP posts and LSA replies keep
 * their own keys.
 */
const SERVICE_FEATURE: Partial<Record<LoginService, string>> = {
  GOOGLE_GBP: "tool:gbp",
  GOOGLE_ADS: "tool:lsa",
  GOOGLE_GA: "tool:analytics",
  GOOGLE_GSC: "tool:analytics",
};

export function loginFeatureFor(service: LoginService): string | null {
  return SERVICE_FEATURE[service] ?? null;
}

/** What the grey account covers. Ads also needs the grey Ads manager row. No grey WhatsApp. */
export const GREY_SERVICES: readonly LoginService[] = [
  "GOOGLE_GBP",
  "GOOGLE_GMAIL",
  "GOOGLE_DRIVE",
  "GOOGLE_GA",
  "GOOGLE_GSC",
  "GOOGLE_ADS",
];

const REFRESH_BUFFER_MS = 5 * 60 * 1000;

// On globalThis, like the other OAuth token caches: instrumentation and server
// actions can load separate copies of this module. Keys: `<agencyId>:<service>`
// (agency logins) and `client:<clientAccountId>:<service>`.
const g = globalThis as unknown as {
  agencyGoogleTokens?: Map<string, { accessToken: string; expiresAt: number }>;
};
const tokens = (g.agencyGoogleTokens ??= new Map());

export function clearLoginCache(): void {
  tokens.clear();
}

export function dropAgencyLoginToken(agencyId: string, service: LoginService): void {
  tokens.delete(`${agencyId}:${service}`);
}

export function dropClientLoginToken(clientAccountId: string, service: GoogleService): void {
  tokens.delete(`client:${clientAccountId}:${service}`);
}

export type LoginTarget = {
  service: LoginService;
  agencyId: string;
  /** Absent for agency-level work: the walk starts at the agency's own login. */
  clientAccountId?: string;
  pinned?: LoginKind | null;
  /**
   * The data source is tied to one agency reporting login (AgencyGoogleLogin):
   * the walk is that login alone, so nothing falls back to another one.
   */
  agencyLoginId?: string | null;
};

type Picked = {
  kind: LoginKind;
  rowId: string;
  accountEmail: string | null;
  managerCustomerId?: string;
  /** CLIENT and AGENCY: the grant to refresh. GREY refreshes through getPlatformGoogleToken. */
  refreshToken?: string;
  /** GREY on the platform GBP account (PlatformConnection GOOGLE_GBP): refreshes through getPlatformGbpToken. */
  greyGbp?: boolean;
  /** Set for an agency reporting login: the id its token is fetched by. */
  agencyLoginId?: string;
  credentialKey?: string;
};

const stop = (code: ClientLoginErrorCode, t: LoginTarget, step: LoginKind) => new ClientLoginError(code, t.service, step);

async function clientStep(t: LoginTarget): Promise<Picked | null> {
  if (!t.clientAccountId) return null;
  const row = await prisma.clientConnection.findUnique({
    where: { clientAccountId_service: { clientAccountId: t.clientAccountId, service: t.service } },
    select: { id: true, status: true, secretsEnc: true, accountEmail: true, oauthClientId: true },
  });
  if (!row) return null;
  if (row.status !== "CONNECTED") throw stop("broken", t, "CLIENT");
  // Made on another OAuth client: reconnect needed, never used (B4).
  if (googleReconnectNeeded(t.service, row.oauthClientId)) throw stop("broken", t, "CLIENT");
  const secrets = JSON.parse(decryptKey(row.secretsEnc)) as Record<string, string>;
  if (!secrets.refreshToken) throw stop("broken", t, "CLIENT");
  return {
    kind: "CLIENT",
    rowId: row.id,
    accountEmail: row.accountEmail ?? secrets.accountEmail ?? null,
    refreshToken: secrets.refreshToken,
    managerCustomerId: t.service === "GOOGLE_ADS" ? secrets.managerCustomerId || undefined : undefined,
  };
}

/**
 * GA and Search Console have no AgencyConnection (agency services are GBP, Ads,
 * Gmail, Drive): the agency's own login for them is its reporting login, the
 * "Google Analytics and Search Console" row on its Accounts tab.
 */
export const REPORTING_LOGIN_SERVICES: readonly LoginService[] = ["GOOGLE_GA", "GOOGLE_GSC"];

/**
 * The agency step for GA/GSC on a data source not tied to one login: the
 * agency's oldest working reporting login. None at all: null (the walk goes on
 * to grey). Some, but none working: broken (never a drop to grey).
 */
async function agencyReportingStep(t: LoginTarget): Promise<Picked | null> {
  const rows = await prisma.agencyGoogleLogin.findMany({
    where: { agencyId: t.agencyId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, status: true, accountEmail: true, oauthClientId: true },
  });
  if (rows.length === 0) return null;
  const row = rows.find((r) => r.status === "CONNECTED" && isPlatformGrant(r.oauthClientId));
  if (!row) throw stop("broken", t, "AGENCY");
  return { kind: "AGENCY", rowId: row.id, accountEmail: row.accountEmail, agencyLoginId: row.id, credentialKey: `AGENCY_LOGIN:${row.id}` };
}

async function agencyStep(t: LoginTarget): Promise<Picked | null> {
  // Read fresh: a stale miss would mean using the grey account.
  const row = await prisma.agencyConnection.findUnique({
    where: { agencyId_service: { agencyId: t.agencyId, service: t.service } },
    select: { id: true, status: true, oauthClientId: true },
  });
  if (!row) return REPORTING_LOGIN_SERVICES.includes(t.service) ? agencyReportingStep(t) : null;
  if (row.status !== "CONNECTED") throw stop("broken", t, "AGENCY");
  // Made on another OAuth client (Magnet's old ones, or before B4): reconnect
  // needed. It stops the walk like BROKEN, so nothing silently uses an old grant
  // and nothing drops to grey.
  if (googleReconnectNeeded(t.service, row.oauthClientId)) throw stop("broken", t, "AGENCY");
  // Throws AgencyConnectionError if it turned BROKEN in between.
  const secrets = await getConnectionSecrets(t.agencyId, t.service as AgencyService);
  if (t.service === "GOOGLE_ADS" && !secrets.managerCustomerId) throw stop("broken", t, "AGENCY");
  return {
    kind: "AGENCY",
    rowId: row.id,
    accountEmail: secrets.accountEmail ?? null,
    refreshToken: secrets.refreshToken,
    managerCustomerId: t.service === "GOOGLE_ADS" ? secrets.managerCustomerId : undefined,
  };
}

/** The agency reporting login a data source is tied to. Missing, another agency's or not working: stops the walk. */
async function agencyLoginStep(t: LoginTarget): Promise<Picked | null> {
  const id = t.agencyLoginId as string;
  const row = await prisma.agencyGoogleLogin.findUnique({
    where: { id },
    select: { id: true, agencyId: true, status: true, accountEmail: true, oauthClientId: true },
  });
  if (!row || row.agencyId !== t.agencyId) throw stop("not_connected", t, "AGENCY");
  if (row.status !== "CONNECTED") throw stop("broken", t, "AGENCY");
  // One grant for every service, always on the platform client (even for GBP when a GBP client is set).
  if (!isPlatformGrant(row.oauthClientId)) throw stop("broken", t, "AGENCY");
  // The token (and its secrets) are read only when fetched: reportingLoginToken.
  return { kind: "AGENCY", rowId: row.id, accountEmail: row.accountEmail, agencyLoginId: row.id, credentialKey: `AGENCY_LOGIN:${row.id}` };
}

async function greyStep(t: LoginTarget): Promise<Picked | null> {
  if (!GREY_SERVICES.includes(t.service)) return null;
  if (t.service === "GOOGLE_GBP" && platformGbpClient()) {
    // The platform GBP account (approved Cloud project) goes first when connected
    // (only with its OAuth client set: without it the grant can't refresh).
    const gbp = await platformConnectionState("GOOGLE_GBP");
    if (gbp) {
      if (gbp.status !== "CONNECTED") throw stop("broken", t, "GREY");
      return { kind: "GREY", rowId: gbp.id, accountEmail: gbp.accountEmail, greyGbp: true };
    }
  }
  const grant = await platformConnectionState("GOOGLE");
  if (!grant) return null;
  if (grant.status !== "CONNECTED") throw stop("broken", t, "GREY");
  let managerCustomerId: string | undefined;
  if (t.service === "GOOGLE_ADS") {
    const ads = await platformConnectionState("GOOGLE_ADS");
    if (!ads) return null;
    if (ads.status !== "CONNECTED") throw stop("broken", t, "GREY");
    if (!ads.secrets.managerCustomerId) return null;
    managerCustomerId = ads.secrets.managerCustomerId;
  }
  // The Google user is the grey grant's, whichever service.
  return { kind: "GREY", rowId: grant.id, accountEmail: grant.accountEmail, managerCustomerId };
}

const STEPS: Record<LoginKind, (t: LoginTarget) => Promise<Picked | null>> = {
  CLIENT: clientStep,
  AGENCY: agencyStep,
  GREY: greyStep,
};

/**
 * Which login, without fetching a token. Throws ClientLoginError for a missing or
 * BROKEN login, and AgencyConnectionError when an agency row turns BROKEN mid-read.
 * Feature gates are the callers' (they already hold the agency).
 */
export async function pickLogin(t: LoginTarget): Promise<Picked> {
  if (t.agencyLoginId) return (await agencyLoginStep(t)) as Picked;
  const order: LoginKind[] = t.pinned ? [t.pinned] : t.clientAccountId ? ["CLIENT", "AGENCY", "GREY"] : ["AGENCY", "GREY"];
  for (const step of order) {
    const picked = await STEPS[step](t);
    if (picked) return picked;
  }
  throw stop("not_connected", t, order[order.length - 1]);
}

/** A fresh access token, or "revoked" on invalid_grant. Other failures throw without the grant in the message. */
export async function refreshAccessToken(
  client: { id: string; secret: string },
  refreshToken: string,
): Promise<{ accessToken: string; expiresIn: number } | "revoked"> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: client.id,
      client_secret: client.secret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  if (!res.ok) {
    const body = await res.text();
    if (body.includes("invalid_grant")) return "revoked";
    throw new Error(`Google token refresh failed (${res.status})`);
  }
  const json = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token || !json.expires_in) throw new Error("Google token refresh returned an invalid response");
  return { accessToken: json.access_token, expiresIn: json.expires_in };
}

function cached(key: string): string | null {
  const hit = tokens.get(key);
  return hit && hit.expiresAt - REFRESH_BUFFER_MS > Date.now() ? hit.accessToken : null;
}

/** The shared access-token cache, for tokens fetched outside this file (reporting logins). */
export const cachedAccessToken = cached;
export function cacheAccessToken(key: string, accessToken: string, expiresInSeconds: number): void {
  tokens.set(key, { accessToken, expiresAt: Date.now() + expiresInSeconds * 1000 });
}

async function agencyToken(t: LoginTarget, p: Picked): Promise<string> {
  const service = t.service as AgencyGoogleService;
  const key = `${t.agencyId}:${t.service}`;
  const hit = cached(key);
  if (hit) return hit;
  const client = googleClientFor(service);
  if (!client || !p.refreshToken) throw new AgencyConnectionError(service, null);
  const res = await refreshAccessToken(client, p.refreshToken);
  if (res === "revoked") {
    const changed = await markConnectionBroken(t.agencyId, service, "Google access was revoked or expired");
    if (changed && t.service === "GOOGLE_GBP") {
      // The loader would otherwise keep trying these ids; they go back on reconnect.
      const { pullAgencyGbpIds } = await import("@/lib/clients/sync-magnet");
      await pullAgencyGbpIds(t.agencyId).catch(() => {});
    }
    if (changed) {
      await notifyDiscord("agency-leads", {
        content: "An agency's Google login stopped working, so the work that needs it has stopped. Reconnect it under Settings → Agencies.",
      });
    }
    throw new AgencyConnectionError(service, null);
  }
  tokens.set(key, { accessToken: res.accessToken, expiresAt: Date.now() + res.expiresIn * 1000 });
  return res.accessToken;
}

async function clientToken(t: LoginTarget, p: Picked): Promise<string> {
  const clientAccountId = t.clientAccountId as string;
  const key = `client:${clientAccountId}:${t.service}`;
  const hit = cached(key);
  if (hit) return hit;
  const client = oauthClientFor(t.service);
  if (!client || !p.refreshToken) throw stop("not_connected", t, "CLIENT");
  const res = await refreshAccessToken(client, p.refreshToken);
  if (res === "revoked") {
    const { count } = await prisma.clientConnection.updateMany({
      where: { clientAccountId, service: t.service, status: "CONNECTED" },
      data: { status: "BROKEN", lastError: "Google access was revoked or expired" },
    });
    if (count > 0) {
      await notifyDiscord("agency-leads", {
        content: "A client's own Google login stopped working, so the work that needs it has stopped. Send the client a new sign-in link from its page.",
      });
    }
    throw stop("broken", t, "CLIENT");
  }
  tokens.set(key, { accessToken: res.accessToken, expiresAt: Date.now() + res.expiresIn * 1000 });
  return res.accessToken;
}

export type WalkedLogin = {
  kind: LoginKind;
  accessToken: string;
  accountEmail: string | null;
  managerCustomerId?: string;
  credentialKey: string;
};

/**
 * The walk plus an access token. Token failures keep their own errors
 * (AgencyConnectionError, PlatformConnectionError) so agency-level callers see
 * what they always did; resolveClientLogin turns them into ClientLoginError.
 */
export async function resolveLogin(t: LoginTarget): Promise<WalkedLogin> {
  const p = await pickLogin(t);
  let accessToken: string;
  if (p.agencyLoginId) {
    // Lazy: reporting-logins imports this file for the refresh and error types.
    const { reportingLoginToken } = await import("@/lib/agency-workspace/reporting-logins");
    accessToken = await reportingLoginToken(p.agencyLoginId, t.service);
  } else {
    if (p.kind === "CLIENT") accessToken = await clientToken(t, p);
    else if (p.kind === "AGENCY") accessToken = await agencyToken(t, p);
    else accessToken = p.greyGbp ? await getPlatformGbpToken() : await getPlatformGoogleToken();
  }
  return {
    kind: p.kind,
    accessToken,
    accountEmail: p.accountEmail,
    managerCustomerId: p.managerCustomerId,
    credentialKey: p.credentialKey ?? `${p.kind}:${p.rowId}`,
  };
}

type ClientTarget = { target: LoginTarget; developerToken?: string };

/** The resolver's preamble: the client's agency, the feature gate, the Ads developer token and the pin. */
async function clientTarget(clientAccountId: string, service: GoogleService): Promise<ClientTarget> {
  const client = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: {
      agencyId: true,
      agency: { select: { kind: true, features: true } },
      dataSources: { where: { service }, select: { pinned: true, agencyLoginId: true } },
    },
  });
  if (!client) throw new ClientLoginError("not_connected", service);
  const feature = loginFeatureFor(service);
  if (feature && !agencyHasFeature(client.agency, feature)) throw new ClientLoginError("feature_off", service);

  const developerToken = service === "GOOGLE_ADS" ? adsDeveloperToken() : undefined;

  const rawPin = client.dataSources[0]?.pinned ?? null;
  if (rawPin !== null && !KINDS.includes(rawPin as LoginKind)) throw new ClientLoginError("not_connected", service);
  const pinned = rawPin as LoginKind | null;
  const agencyLoginId = client.dataSources[0]?.agencyLoginId ?? null;
  return { target: { service, agencyId: client.agencyId, clientAccountId, pinned, agencyLoginId }, developerToken };
}

/**
 * The legacy Ads developer token, or undefined. Google Ads API access now belongs
 * to the Cloud project behind PLATFORM_GOOGLE_CLIENT_ID (Sept 2026), so a missing
 * token no longer blocks Ads; when one is set it is still sent.
 */
function adsDeveloperToken(): string | undefined {
  return process.env.PLATFORM_GOOGLE_ADS_DEVELOPER_TOKEN?.trim() || undefined;
}

/** Access token only: a refresh inside googleapis would skip the BROKEN marking. */
function accessTokenAuth(accessToken: string): OAuth2Client {
  const auth = new google.auth.OAuth2();
  auth.setCredentials({ access_token: accessToken });
  return auth;
}

/**
 * The login for this client's work on this service. Throws ClientLoginError:
 * `feature_off` when the client's agency lacks the feature, `broken` when the
 * login the walk stops at is BROKEN or was just revoked, `not_connected` when
 * there is none.
 */
export async function resolveClientLogin(clientAccountId: string, service: GoogleService): Promise<ResolvedLogin> {
  const { target } = await clientTarget(clientAccountId, service);

  let login: WalkedLogin;
  try {
    login = await resolveLogin(target);
  } catch (err) {
    if (err instanceof AgencyConnectionError) throw new ClientLoginError("broken", service, "AGENCY");
    if (err instanceof PlatformConnectionError) {
      throw new ClientLoginError(err.reason === "revoked" ? "broken" : "not_connected", service, "GREY");
    }
    throw err;
  }

  return resolvedLoginFrom(login, service);
}

/** A walked login as the ResolvedLogin the Google fetchers take (Ads adds the platform developer token when set). */
export function resolvedLoginFrom(login: WalkedLogin, service: LoginService): ResolvedLogin {
  const developerToken = service === "GOOGLE_ADS" ? adsDeveloperToken() : undefined;
  return {
    kind: login.kind,
    auth: accessTokenAuth(login.accessToken),
    ...(developerToken ? { developerToken } : {}),
    ...(login.managerCustomerId ? { managerCustomerId: login.managerCustomerId } : {}),
    credentialKey: login.credentialKey,
  };
}

/** The access token a ResolvedLogin carries. */
export function accessTokenOf(login: ResolvedLogin): string {
  return String(login.auth.credentials.access_token ?? "");
}

export type LoginCheck = { ok: true; kind: LoginKind } | { ok: false; code: ClientLoginErrorCode };

/**
 * Readiness without fetching a token: the same preamble and walk as
 * resolveClientLogin (feature gate, developer token, pin, client → agency →
 * grey, BROKEN stops). A revoked grant is still only noticed on the real call.
 */
export async function checkClientLogin(clientAccountId: string, service: GoogleService): Promise<LoginCheck> {
  try {
    const { target } = await clientTarget(clientAccountId, service);
    const picked = await pickLogin(target);
    return { ok: true, kind: picked.kind };
  } catch (err) {
    return asCheck(err);
  }
}

function asCheck(err: unknown): LoginCheck {
  if (err instanceof ClientLoginError) return { ok: false, code: err.code };
  if (err instanceof AgencyConnectionError) return { ok: false, code: "broken" };
  throw err;
}

/**
 * checkClientLogin for many clients with a fixed number of queries: one for the
 * clients (agency, features, pin), one for their own logins. A client with no
 * own login and no pin walks exactly its agency's steps (agency → grey), so that
 * walk runs once per agency and is shared; the rare client with its own login
 * or a pin runs checkClientLogin itself. Same answers as checkClientLogin.
 */
export async function checkClientLogins(clientAccountIds: string[], service: GoogleService): Promise<Map<string, LoginCheck>> {
  const out = new Map<string, LoginCheck>();
  const ids = [...new Set(clientAccountIds)];
  if (ids.length === 0) return out;
  const [clients, own] = await Promise.all([
    prisma.clientAccount.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        agencyId: true,
        agency: { select: { kind: true, features: true } },
        dataSources: { where: { service }, select: { pinned: true, agencyLoginId: true } },
      },
    }),
    prisma.clientConnection.findMany({
      where: { clientAccountId: { in: ids }, service },
      select: { clientAccountId: true },
    }),
  ]);
  const byId = new Map(clients.map((c) => [c.id, c]));
  const ownLogin = new Set(own.map((r) => r.clientAccountId));
  const perAgency = new Map<string, Promise<LoginCheck>>();
  const agencyWalk = async (agencyId: string, agency: { kind: string; features: string[] }): Promise<LoginCheck> => {
    try {
      const feature = loginFeatureFor(service);
      if (feature && !agencyHasFeature(agency, feature)) throw new ClientLoginError("feature_off", service);
      const picked = await pickLogin({ service, agencyId });
      return { ok: true, kind: picked.kind };
    } catch (err) {
      return asCheck(err);
    }
  };
  for (const id of ids) {
    const c = byId.get(id);
    if (!c) {
      out.set(id, { ok: false, code: "not_connected" });
      continue;
    }
    if (ownLogin.has(id) || (c.dataSources[0]?.pinned ?? null) !== null || c.dataSources[0]?.agencyLoginId) {
      out.set(id, await checkClientLogin(id, service));
      continue;
    }
    let walk = perAgency.get(c.agencyId);
    if (!walk) {
      walk = agencyWalk(c.agencyId, c.agency);
      perAgency.set(c.agencyId, walk);
    }
    out.set(id, await walk);
  }
  return out;
}

/**
 * After Google rejects this client's token (401): drop every cached token the
 * walk could have used for it, so the next resolve refreshes and notices a
 * revoked grant.
 */
export async function forgetClientLogin(clientAccountId: string, service: GoogleService): Promise<void> {
  dropClientLoginToken(clientAccountId, service);
  const client = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { agencyId: true, dataSources: { where: { service }, select: { agencyLoginId: true } } },
  });
  if (client) dropAgencyLoginToken(client.agencyId, service);
  const loginId = client?.dataSources?.[0]?.agencyLoginId;
  if (loginId) tokens.delete(`agencylogin:${loginId}`);
  if (client && !loginId && REPORTING_LOGIN_SERVICES.includes(service)) {
    // The agency step may have used any of its reporting logins.
    const logins = await prisma.agencyGoogleLogin.findMany({ where: { agencyId: client.agencyId }, select: { id: true } });
    for (const l of logins) tokens.delete(`agencylogin:${l.id}`);
  }
  if (GREY_SERVICES.includes(service)) dropPlatformGoogleToken();
  if (service === "GOOGLE_GBP") dropPlatformGbpToken();
}

/**
 * The grey Ads manager's own login (for linking clients to it, spec §6.1 "Grey
 * Ads"): the grey step of the same walk, pinned, plus the developer token when
 * one is set. Throws ClientLoginError not_connected / broken.
 */
export async function resolveGreyAdsLogin(): Promise<ResolvedLogin & { managerCustomerId: string }> {
  const developerToken = adsDeveloperToken();
  // The grey step never reads the agency; the pin keeps the walk on it alone.
  const target: LoginTarget = { service: "GOOGLE_ADS", agencyId: "", pinned: "GREY" };
  let login: WalkedLogin;
  try {
    login = await resolveLogin(target);
  } catch (err) {
    if (err instanceof PlatformConnectionError) {
      throw new ClientLoginError(err.reason === "revoked" ? "broken" : "not_connected", "GOOGLE_ADS", "GREY");
    }
    throw err;
  }
  if (!login.managerCustomerId) throw new ClientLoginError("not_connected", "GOOGLE_ADS", "GREY");
  return {
    kind: login.kind,
    auth: accessTokenAuth(login.accessToken),
    ...(developerToken ? { developerToken } : {}),
    managerCustomerId: login.managerCustomerId,
    credentialKey: login.credentialKey,
  };
}
