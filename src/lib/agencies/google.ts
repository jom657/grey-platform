// Which Google login an id uses. GBP and LSA functions already get a location or
// customer id, so the choice is made here: an id on a white-label client always
// uses its agency's login, and never ours. Null below means the house login.
import prisma from "@/lib/prisma";
import { notifyDiscord } from "@/lib/notifications/discord";
import { AgencyConnectionError, getConnectionSecrets, markConnectionBroken } from "./connections";
import { googleClientFor, type AgencyGoogleService } from "./google-oauth";

const MAP_TTL_MS = 60_000;
const REFRESH_BUFFER_MS = 5 * 60 * 1000;

type IdMap = { at: number; gbp: Map<string, string>; lsa: Map<string, string> };
let idMap: IdMap | null = null;
const tokens = new Map<string, { accessToken: string; expiresAt: number }>();

/** After anything that changes whose id is whose, or which login an agency has. */
export function clearAgencyGoogleCache(): void {
  idMap = null;
  tokens.clear();
}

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

async function loadIdMap(): Promise<IdMap> {
  if (idMap && Date.now() - idMap.at < MAP_TTL_MS) return idMap;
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
  idMap = { at: Date.now(), gbp, lsa };
  return idMap;
}

export async function agencyForGbpLocation(locationOrPostName: string): Promise<string | null> {
  return (await loadIdMap()).gbp.get(locationId(locationOrPostName)) ?? null;
}

export async function agencyForLsaCustomer(customerId: string): Promise<string | null> {
  return (await loadIdMap()).lsa.get(digits(customerId)) ?? null;
}

export async function getAgencyGoogleToken(agencyId: string, service: AgencyGoogleService): Promise<string> {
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
