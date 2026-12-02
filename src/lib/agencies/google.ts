// Which Google login an agency's work uses, for every agency (Magnet included,
// Task B0). The order lives in one place, src/lib/platform/client-login.ts
// (resolveLogin / pickLogin): this file runs that walk without the client step
// (agency's own connection → the platform grey account → fail). A BROKEN own
// login fails; it never drops to grey. Client work (GBP and LSA calls on a
// client's location or customer id) uses resolveClientLogin instead, with the id
// owner from ClientDataSourceId (src/lib/platform/data-source-ids.ts).
import prisma from "@/lib/prisma";
import { AgencyConnectionError } from "./connections";
import { agencyHasFeature } from "./features";
import type { AgencyGoogleService } from "./google-oauth";
import { dropPlatformGoogleToken } from "@/lib/platform/google";
import { PlatformConnectionError } from "@/lib/platform/connections";
import { ownerOfExternalId } from "@/lib/platform/data-source-ids";
import {
  ClientLoginError,
  GREY_SERVICES,
  clearLoginCache,
  dropAgencyLoginToken,
  loginFeatureFor,
  pickLogin,
  resolveLogin,
} from "@/lib/platform/client-login";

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

/**
 * Can this client's stored row (a queued reply or post) use this location? The
 * location must be one of the client's own GBP ids (ClientDataSourceId):
 * otherwise the call would quietly run on another client's, or agency's, login.
 */
export async function locationUsableByClient(clientAccountId: string, locationName: string): Promise<boolean> {
  const owner = await ownerOfExternalId("GOOGLE_GBP", locationName);
  return owner?.clientAccountId === clientAccountId;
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
