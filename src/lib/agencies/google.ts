// Which Google login an agency's work uses, for every agency (Magnet included,
// Task B0). The order lives in one place, src/lib/platform/client-login.ts
// (resolveLogin / pickLogin): this file runs that walk without the client step
// (agency's own connection → the platform grey account → fail). A BROKEN own
// login fails; it never drops to grey. GBP and LSA functions get a location or
// customer id, so the agency is found from the id here; an id on no client
// belongs to the house agency (team work with no client). B3 moves the GBP/LSA
// callers onto resolveClientLogin.
import prisma from "@/lib/prisma";
import { AgencyConnectionError } from "./connections";
import { HOUSE_AGENCY_ID } from "./constants";
import { agencyHasFeature } from "./features";
import type { AgencyGoogleService } from "./google-oauth";
import { dropPlatformGoogleToken } from "@/lib/platform/google";
import { PlatformConnectionError } from "@/lib/platform/connections";
import {
  ClientLoginError,
  GREY_SERVICES,
  clearLoginCache,
  dropAgencyLoginToken,
  loginFeatureFor,
  pickLogin,
  resolveLogin,
} from "@/lib/platform/client-login";

type IdMap = { gbp: Map<string, string>; lsa: Map<string, string> };

/** After anything that changes which login an agency has. */
export function clearAgencyGoogleCache(): void {
  clearLoginCache();
}

/** After Google rejects a token: the next call refreshes, which notices a revoked grant. */
export function dropAgencyGoogleToken(agencyId: string, service: AgencyGoogleService): void {
  dropAgencyLoginToken(agencyId, service);
  // The agency may be on the grey account; refreshing it is cheap.
  if (GREY_SERVICES.includes(service)) dropPlatformGoogleToken();
}

/** Services the grey account covered before B2: its failures stay PlatformConnectionError for their callers. */
const GREY_ERROR_SERVICES: readonly AgencyGoogleService[] = ["GOOGLE_GBP", "GOOGLE_GMAIL", "GOOGLE_DRIVE"];

/**
 * The walk's errors in the shapes agency-level callers already handle: the
 * agency's own login → AgencyConnectionError; the grey account (GBP, Gmail,
 * Drive) → PlatformConnectionError. Ads failures are always AgencyConnectionError.
 */
function asAgencyError(err: unknown, service: AgencyGoogleService): unknown {
  const greyErrors = GREY_ERROR_SERVICES.includes(service);
  if (err instanceof ClientLoginError) {
    if (err.step === "GREY" && greyErrors) {
      return new PlatformConnectionError("GOOGLE", err.code === "broken" ? "broken" : "not connected");
    }
    return new AgencyConnectionError(service, null);
  }
  if (err instanceof PlatformConnectionError && !greyErrors) return new AgencyConnectionError(service, null);
  return err;
}

async function assertAgencyFeature(agencyId: string, service: AgencyGoogleService): Promise<void> {
  const feature = loginFeatureFor(service);
  if (!feature) return;
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { kind: true, features: true } });
  if (!agency || !agencyHasFeature(agency, feature)) throw new AgencyConnectionError(service, null);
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
 * Agency Google work: the shared walk without a client (own login → grey →
 * AgencyConnectionError / PlatformConnectionError). Features are checked here so
 * every GBP or LSA call stops when it's turned off, however it got here: ticks,
 * stored rows or a click.
 */
export async function resolveAgencyGoogle(agencyId: string, service: AgencyGoogleService): Promise<AgencyGoogleLogin> {
  await assertAgencyFeature(agencyId, service);
  try {
    const login = await resolveLogin({ agencyId, service });
    return { kind: login.kind === "GREY" ? "GREY" : "AGENCY", accessToken: login.accessToken, accountEmail: login.accountEmail };
  } catch (err) {
    throw asAgencyError(err, service);
  }
}

export async function getAgencyGoogleToken(agencyId: string, service: AgencyGoogleService): Promise<string> {
  return (await resolveAgencyGoogle(agencyId, service)).accessToken;
}

/**
 * Digits only: goes in the Google Ads `login-customer-id` header. The manager of
 * the login the walk picks: the agency's own, else the grey Ads manager.
 */
export async function agencyManagerId(agencyId: string): Promise<string> {
  try {
    const { managerCustomerId } = await pickLogin({ agencyId, service: "GOOGLE_ADS" });
    if (!managerCustomerId) throw new AgencyConnectionError("GOOGLE_ADS", null);
    return managerCustomerId;
  } catch (err) {
    throw asAgencyError(err, "GOOGLE_ADS");
  }
}
