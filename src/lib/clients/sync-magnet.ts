import type { ClientAccount } from "@prisma/client";
import prisma from "@/lib/prisma";
import { HOUSE_AGENCY_ID } from "@/lib/agencies/constants";
import { isMagnetConfigured } from "@/lib/magnet/db";
import {
  createMagnetClient,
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
export function clientAccountToMagnetPatch(
  account: ClientAccount
): MagnetClientPatch {
  // A white-label client's accounts aren't ours: the data vendor and the GBP
  // loader would try them with our credentials. Their ids stay hub-only until
  // those pipelines can use the agency's own logins.
  const isWhiteLabel = !!account.agencyId && account.agencyId !== HOUSE_AGENCY_ID;
  return {
    business_name: account.businessName,
    client_name: account.contactName,
    website: account.website,
    ...(isWhiteLabel
      ? {}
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

  const patch = clientAccountToMagnetPatch(account);

  if (account.magnetClientId != null) {
    await updateMagnetClient(account.magnetClientId, patch);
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

  return magnetClientId;
}
