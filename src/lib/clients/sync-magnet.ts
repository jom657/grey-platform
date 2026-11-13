import type { ClientAccount } from "@prisma/client";
import prisma from "@/lib/prisma";
import { HOUSE_AGENCY_ID } from "@/lib/agencies/constants";
import { isMagnetConfigured } from "@/lib/magnet/db";
import { agencyHasFeature } from "@/lib/agencies/features";
import {
  createMagnetClient,
  setMagnetGbpLogin,
  updateMagnetClient,
} from "@/lib/magnet/clients-admin";
import type {
  MagnetClientPatch,
  MagnetClientCreate,
} from "@/lib/magnet/clients-admin-schema";

/**
 * Map a ClientAccount (the hub, source of truth) onto the magnet `clients`
 * column shape. The hub owns these fields going forward; the magnet row is
 * kept valid only so the existing analytics KPI queries — which still JOIN on
 * `clients.id` and read platform IDs off the row — keep working untouched.
 */
export function clientAccountToMagnetPatch(account: ClientAccount): MagnetClientPatch {
  // A white-label client's accounts aren't ours: the data vendor and the GBP
  // loader would read them with our credentials. Their ids are cleared, not just
  // left out, so a client moved from Magnet stops being read with our logins.
  // GBP ids go back separately (pushClientGbpIds) once the agency's login works.
  const isWhiteLabel = !!account.agencyId && account.agencyId !== HOUSE_AGENCY_ID;
  return {
    business_name: account.businessName,
    client_name: account.contactName,
    website: account.website,
    ...(isWhiteLabel
      ? { ga_id: null, fb_account_id: null, google_ads_id: null, lsa_customer_id: null, gbp_location_ids: null }
      : {
          ga_id: account.gaId,
          fb_account_id: account.fbAccountId,
          google_ads_id: account.googleAdsId,
          lsa_customer_id: account.lsaCustomerId,
          gbp_location_ids: account.gbpLocationIds,
        }),
    ghl_location_id: account.ghlLocationId,
    services: account.services,
    client_drive: account.clientDrive,
    client_sheet: account.clientSheet,
    swydo_dasboard_link: account.swydoDashboardLink,
    geogrids: account.geogrids,
    geogrid_links: account.geogridLinks,
    review_link: account.reviewLink,
    advice_local_link: account.adviceLocalLink,
    client_status: account.status === "ACTIVE",
  };
}

/** The agency has GBP turned on and a working Google login for it. */
export async function agencyHasGbpLogin(agencyId: string): Promise<boolean> {
  const [connection, agency] = await Promise.all([
    prisma.agencyConnection.findUnique({
      where: { agencyId_service: { agencyId, service: "GOOGLE_GBP" } },
      select: { status: true },
    }),
    prisma.agency.findUnique({ where: { id: agencyId }, select: { kind: true, features: true } }),
  ]);
  return connection?.status === "CONNECTED" && !!agency && agencyHasFeature(agency, "tool:gbp");
}

/**
 * Send one white-label client's GBP ids to analytics. The loader's login column
 * is named first; if that fails (e.g. the column doesn't exist yet) the ids are
 * not sent, since the loader would read them with our login.
 */
export async function pushClientGbpIds(magnetClientId: number, agencyId: string, ids: string | null): Promise<void> {
  try {
    await setMagnetGbpLogin(magnetClientId, agencyId);
    await updateMagnetClient(magnetClientId, { gbp_location_ids: ids });
  } catch (err) {
    console.error("[agency-google] GBP id push failed:", err instanceof Error ? err.message : "error");
  }
}

/** After an agency's Google login connects or GBP is turned on: send its clients' GBP ids. */
export async function pushAgencyGbpIds(agencyId: string): Promise<void> {
  if (!isMagnetConfigured()) return;
  if (!(await agencyHasGbpLogin(agencyId))) return;
  const clients = await prisma.clientAccount.findMany({
    where: { agencyId, magnetClientId: { not: null }, gbpLocationIds: { not: null } },
    select: { magnetClientId: true, gbpLocationIds: true },
  });
  for (const c of clients) await pushClientGbpIds(c.magnetClientId!, agencyId, c.gbpLocationIds);
}

/** After an agency's Google login breaks or GBP is turned off: take its clients' GBP ids back. */
export async function pullAgencyGbpIds(agencyId: string): Promise<void> {
  if (!isMagnetConfigured()) return;
  const clients = await prisma.clientAccount.findMany({
    where: { agencyId, magnetClientId: { not: null } },
    select: { magnetClientId: true },
  });
  for (const c of clients) {
    try {
      await updateMagnetClient(c.magnetClientId!, { gbp_location_ids: null });
    } catch (err) {
      console.error("[agency-google] GBP id pull failed:", err instanceof Error ? err.message : "error");
    }
  }
}

/**
 * Write-through bridge: push a ClientAccount down to its magnet `clients` row.
 *
 * - If the account already has `magnetClientId`, UPDATE that row.
 * - Otherwise INSERT a new magnet row, capture its id, and persist it back onto
 *   the ClientAccount (and the linked Project, for back-compat with
 *   `resolveMagnetClient`).
 *
 * Returns the resolved `magnetClientId`, or `null` when the magnet DB is not
 * configured (the hub still works standalone — analytics just can't resolve it
 * until magnet is wired up).
 */
export async function syncClientAccountToMagnet(
  account: ClientAccount
): Promise<number | null> {
  if (!isMagnetConfigured()) return null;

  const isWhiteLabel = !!account.agencyId && account.agencyId !== HOUSE_AGENCY_ID;
  const patch = clientAccountToMagnetPatch(account);
  const pushGbp = isWhiteLabel && !!account.gbpLocationIds && (await agencyHasGbpLogin(account.agencyId));

  if (account.magnetClientId != null) {
    await updateMagnetClient(account.magnetClientId, patch);
    if (pushGbp) await pushClientGbpIds(account.magnetClientId, account.agencyId, account.gbpLocationIds);
    return account.magnetClientId;
  }

  // No magnet row yet — create one. business_name is guaranteed by the hub.
  const created = await createMagnetClient(patch as MagnetClientCreate);
  const magnetClientId = created.id;

  await prisma.clientAccount.update({
    where: { id: account.id },
    data: { magnetClientId },
  });
  // Keep the legacy Project.magnetClientId in sync so resolveMagnetClient
  // short-circuits without a name match.
  await prisma.project.updateMany({
    where: { clientAccountId: account.id },
    data: { magnetClientId },
  });
  if (pushGbp) await pushClientGbpIds(magnetClientId, account.agencyId, account.gbpLocationIds);

  return magnetClientId;
}
