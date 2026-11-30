// Which Google login an id uses. GBP and LSA functions already get a location or
// customer id, so the choice is made here: an id on a white-label client always
// uses its agency's login, and never ours. Null below means the house login.
import prisma from "@/lib/prisma";
import { notifyDiscord } from "@/lib/notifications/discord";
import { AgencyConnectionError, getConnectionSecrets, markConnectionBroken } from "./connections";
import { googleClientFor, type AgencyGoogleService } from "./google-oauth";
import { dropPlatformGoogleToken, getPlatformGoogleToken } from "@/lib/platform/google";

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
  if (service === "GOOGLE_GBP") dropPlatformGoogleToken();
}

/** Any own row, CONNECTED or BROKEN. Read fresh: a stale miss would mean using the grey account. */
async function hasOwnConnection(agencyId: string, service: AgencyGoogleService): Promise<boolean> {
  const row = await prisma.agencyConnection.findUnique({
    where: { agencyId_service: { agencyId, service } },
    select: { status: true },
  });
  return !!row;
}

const SERVICE_FEATURE: Record<AgencyGoogleService, string> = {
  GOOGLE_GBP: "tool:gbp",
  GOOGLE_ADS: "tool:lsa",
};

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
 * Read fresh every time. A stale miss here would mean using our own login, so
 * this isn't worth caching: it's one small query per Google call.
 */
async function loadIdMap(): Promise<IdMap> {
  const clients = await prisma.clientAccount.findMany({
    where: { agency: { kind: "WHITE_LABEL" } },
    select: { agencyId: true, gbpLocationIds: true, lsaCustomerId: true },
  });
  const gbp = new Map<string, string>();
  const lsa = new Map<string, string>();
  for (const c of clients) {
    for (const id of splitIds(c.gbpLocationIds)) gbp.set(locationId(id), c.agencyId);
    for (const id of splitIds(c.lsaCustomerId)) lsa.set(digits(id), c.agencyId);
  }
  return { gbp, lsa };
}

export async function agencyForGbpLocation(locationOrPostName: string): Promise<string | null> {
  return (await loadIdMap()).gbp.get(locationId(locationOrPostName)) ?? null;
}

export async function agencyForLsaCustomer(customerId: string): Promise<string | null> {
  return (await loadIdMap()).lsa.get(digits(customerId)) ?? null;
}

/**
 * Can this client's stored row (a queued reply or post) use this location? A
 * white-label client's location must still be on one of its agency's clients:
 * otherwise the call would quietly run on our login.
 */
export async function locationUsableByClient(clientAccountId: string, locationName: string): Promise<boolean> {
  const client = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { agencyId: true, agency: { select: { kind: true } } },
  });
  if (client?.agency?.kind !== "WHITE_LABEL") return true;
  return (await agencyForGbpLocation(locationName)) === client.agencyId;
}

export async function getAgencyGoogleToken(agencyId: string, service: AgencyGoogleService): Promise<string> {
  // The feature is checked here so that every GBP or LSA call stops when it's
  // turned off, however it got here: ticks, stored rows or a person clicking.
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { features: true } });
  if (!agency?.features.includes(SERVICE_FEATURE[service])) {
    throw new AgencyConnectionError(service, null);
  }
  // No login of its own → the platform grey account (GBP only; there is no grey
  // Ads account). A BROKEN own login still fails below: it never drops to grey.
  if (service === "GOOGLE_GBP" && !(await hasOwnConnection(agencyId, service))) {
    return getPlatformGoogleToken();
  }
  const key = `${agencyId}:${service}`;
  const cached = tokens.get(key);
  if (cached && cached.expiresAt - REFRESH_BUFFER_MS > Date.now()) return cached.accessToken;

  const { refreshToken } = await getConnectionSecrets(agencyId, service);
  const client = googleClientFor(service);
  if (!client || !refreshToken) throw new AgencyConnectionError(service, null);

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
    if (body.includes("invalid_grant")) {
      const changed = await markConnectionBroken(agencyId, service, "Google access was revoked or expired");
      if (changed && service === "GOOGLE_GBP") {
        // The loader would otherwise keep trying these ids; they go back on reconnect.
        const { pullAgencyGbpIds } = await import("@/lib/clients/sync-magnet");
        await pullAgencyGbpIds(agencyId).catch(() => {});
      }
      if (changed) {
        await notifyDiscord("agency-leads", {
          content: "An agency's Google login stopped working, so its LSA or GBP work has stopped. Reconnect it under Settings → Agencies.",
        });
      }
      throw new AgencyConnectionError(service, null);
    }
    throw new Error(`Google token refresh failed (${res.status})`);
  }
  const json = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token || !json.expires_in) throw new Error("Google token refresh returned an invalid response");
  tokens.set(key, { accessToken: json.access_token, expiresAt: Date.now() + json.expires_in * 1000 });
  return json.access_token;
}

/** Digits only: goes in the Google Ads `login-customer-id` header. */
export async function agencyManagerId(agencyId: string): Promise<string> {
  const { managerCustomerId } = await getConnectionSecrets(agencyId, "GOOGLE_ADS");
  if (!managerCustomerId) throw new AgencyConnectionError("GOOGLE_ADS", null);
  return managerCustomerId;
}
