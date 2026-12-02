// Which Google login an agency's work uses, for every agency (Magnet included,
// Task B0): the agency's own connection → the platform grey account (GBP, Gmail,
// Drive) → fail. A BROKEN own login fails; it never drops to grey. There is no
// grey Ads account and no server-setting login. GBP and LSA functions get a
// location or customer id, so the agency is found from the id here; an id on no
// client belongs to the house agency (team work with no client).
import prisma from "@/lib/prisma";
import { notifyDiscord } from "@/lib/notifications/discord";
import { AgencyConnectionError, getConnectionSecrets, markConnectionBroken } from "./connections";
import { HOUSE_AGENCY_ID } from "./constants";
import { agencyHasFeature } from "./features";
import { googleClientFor, type AgencyGoogleService } from "./google-oauth";
import { dropPlatformGoogleToken, getPlatformGoogleToken } from "@/lib/platform/google";
import { getPlatformConnection } from "@/lib/platform/connections";

const MAP_TTL_MS = 60_000;
const REFRESH_BUFFER_MS = 5 * 60 * 1000;

type IdMap = { gbp: Map<string, string>; lsa: Map<string, string> };

// On globalThis, like the other OAuth token caches: instrumentation and server
// actions can load separate copies of this module.
const g = globalThis as unknown as {
  agencyGoogleTokens?: Map<string, { accessToken: string; expiresAt: number }>;
};
const tokens = (g.agencyGoogleTokens ??= new Map());

/** After anything that changes which login an agency has. */
export function clearAgencyGoogleCache(): void {
  tokens.clear();
}

/** After Google rejects a token: the next call refreshes, which notices a revoked grant. */
export function dropAgencyGoogleToken(agencyId: string, service: AgencyGoogleService): void {
  tokens.delete(`${agencyId}:${service}`);
  // The agency may be on the grey account; refreshing it is cheap.
  if (GREY_SERVICES.includes(service)) dropPlatformGoogleToken();
}

/** Any own row, CONNECTED or BROKEN. Read fresh: a stale miss would mean using the grey account. */
async function hasOwnConnection(agencyId: string, service: AgencyGoogleService): Promise<boolean> {
  const row = await prisma.agencyConnection.findUnique({
    where: { agencyId_service: { agencyId, service } },
    select: { status: true },
  });
  return !!row;
}

/** Services gated by an agency feature. Gmail and Drive aren't features. */
const SERVICE_FEATURE: Partial<Record<AgencyGoogleService, string>> = {
  GOOGLE_GBP: "tool:gbp",
  GOOGLE_ADS: "tool:lsa",
};

/** Services the grey account covers when an agency has no row of its own. */
const GREY_SERVICES: readonly AgencyGoogleService[] = ["GOOGLE_GBP", "GOOGLE_GMAIL", "GOOGLE_DRIVE"];

/** The location id from a bare id, `locations/ID`, an account path or a post name. */
function locationId(token: string): string {
  const m = token.match(/locations\/([^/:?]+)/);
  return m ? m[1] : token.trim();
}

const digits = (id: string) => id.replace(/\D/g, "");

const splitIds = (raw: string | null) =>
  (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * Read fresh every time. A stale miss here would mean using the house agency's
 * login, so this isn't worth caching: it's one small query per Google call. An id
 * listed on both a house and another agency's client maps to the other agency, so
 * it can't end up on the house login.
 */
async function loadIdMap(): Promise<IdMap> {
  const clients = await prisma.clientAccount.findMany({
    where: { OR: [{ gbpLocationIds: { not: null } }, { lsaCustomerId: { not: null } }] },
    select: { agencyId: true, gbpLocationIds: true, lsaCustomerId: true },
  });
  const gbp = new Map<string, string>();
  const lsa = new Map<string, string>();
  const put = (m: Map<string, string>, id: string, agencyId: string) => {
    const had = m.get(id);
    if (!had || had === HOUSE_AGENCY_ID) m.set(id, agencyId);
  };
  for (const c of clients) {
    for (const id of splitIds(c.gbpLocationIds)) put(gbp, locationId(id), c.agencyId);
    for (const id of splitIds(c.lsaCustomerId)) put(lsa, digits(id), c.agencyId);
  }
  return { gbp, lsa };
}

/** The agency whose client lists this location; null when no client does (callers use the house agency). */
export async function agencyForGbpLocation(locationOrPostName: string): Promise<string | null> {
  return (await loadIdMap()).gbp.get(locationId(locationOrPostName)) ?? null;
}

/** The agency whose client lists this customer id; null when no client does (callers use the house agency). */
export async function agencyForLsaCustomer(customerId: string): Promise<string | null> {
  return (await loadIdMap()).lsa.get(digits(customerId)) ?? null;
}

/**
 * Can this client's stored row (a queued reply or post) use this location? The
 * location must still resolve to the client's own agency: otherwise the call
 * would quietly run on another agency's login.
 */
export async function locationUsableByClient(clientAccountId: string, locationName: string): Promise<boolean> {
  const client = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { agencyId: true },
  });
  if (!client) return false;
  return ((await agencyForGbpLocation(locationName)) ?? HOUSE_AGENCY_ID) === client.agencyId;
}

export type AgencyGoogleLogin = {
  kind: "AGENCY" | "GREY";
  accessToken: string;
  /** The signed-in address (Gmail/Drive own logins and the grey account); null when unknown. */
  accountEmail: string | null;
};

/**
 * The one resolver for agency Google work: own login → grey (GBP, Gmail, Drive)
 * → AgencyConnectionError. Features are checked here so every GBP or LSA call
 * stops when it's turned off, however it got here: ticks, stored rows or a click.
 */
export async function resolveAgencyGoogle(agencyId: string, service: AgencyGoogleService): Promise<AgencyGoogleLogin> {
  const feature = SERVICE_FEATURE[service];
  if (feature) {
    const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { kind: true, features: true } });
    if (!agency || !agencyHasFeature(agency, feature)) throw new AgencyConnectionError(service, null);
  }
  if (!(await hasOwnConnection(agencyId, service))) {
    if (!GREY_SERVICES.includes(service)) throw new AgencyConnectionError(service, null);
    const accessToken = await getPlatformGoogleToken();
    const conn = await getPlatformConnection("GOOGLE");
    return { kind: "GREY", accessToken, accountEmail: conn?.accountEmail ?? null };
  }
  // A BROKEN own row throws here: it never drops to grey.
  const secrets = await getConnectionSecrets(agencyId, service);
  const accountEmail = secrets.accountEmail ?? null;
  const key = `${agencyId}:${service}`;
  const cached = tokens.get(key);
  if (cached && cached.expiresAt - REFRESH_BUFFER_MS > Date.now()) {
    return { kind: "AGENCY", accessToken: cached.accessToken, accountEmail };
  }

  const client = googleClientFor(service);
  if (!client || !secrets.refreshToken) throw new AgencyConnectionError(service, null);

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: client.id,
      client_secret: client.secret,
      refresh_token: secrets.refreshToken,
      grant_type: "refresh_token",
    }),
  });
  if (!res.ok) {
    const body = await res.text();
    if (body.includes("invalid_grant")) {
      const changed = await markConnectionBroken(agencyId, service, "Google access was revoked or expired");
      if (changed && service === "GOOGLE_GBP") {
        // The loader would otherwise keep trying these ids; they go back on reconnect.
        const { pullAgencyGbpIds } = await import("@/lib/clients/sync-magnet");
        await pullAgencyGbpIds(agencyId).catch(() => {});
      }
      if (changed) {
        await notifyDiscord("agency-leads", {
          content: "An agency's Google login stopped working, so the work that needs it has stopped. Reconnect it under Settings → Agencies.",
        });
      }
      throw new AgencyConnectionError(service, null);
    }
    throw new Error(`Google token refresh failed (${res.status})`);
  }
  const json = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token || !json.expires_in) throw new Error("Google token refresh returned an invalid response");
  tokens.set(key, { accessToken: json.access_token, expiresAt: Date.now() + json.expires_in * 1000 });
  return { kind: "AGENCY", accessToken: json.access_token, accountEmail };
}

export async function getAgencyGoogleToken(agencyId: string, service: AgencyGoogleService): Promise<string> {
  return (await resolveAgencyGoogle(agencyId, service)).accessToken;
}

/** Digits only: goes in the Google Ads `login-customer-id` header. */
export async function agencyManagerId(agencyId: string): Promise<string> {
  const { managerCustomerId } = await getConnectionSecrets(agencyId, "GOOGLE_ADS");
  if (!managerCustomerId) throw new AgencyConnectionError("GOOGLE_ADS", null);
  return managerCustomerId;
}
