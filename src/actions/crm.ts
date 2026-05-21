"use server";

// Server actions for the HighLevel (CRM) integration admin surface.
//
// Naming convention mirrors `lib/crm/*` — public-facing surfaces use the
// "crm" / "CRM" word, internal storage keeps "Ghl" / "ghlLocationId"
// since the HighLevel brand-string filter doesn't see DB columns.

import { requireAdminOrManager } from "@/lib/agents/auth";
import prisma from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import type { ConnectedLocationView } from "@/lib/crm/types";

const SETTINGS_PATH = "/admin/integrations/crm";
const EXPIRING_SOON_MS = 5 * 60 * 1000; // 5 minutes

/**
 * Lists every connected HighLevel sub-account, plus how many MagnetOS
 * projects and clients each one is wired to. Drives the admin
 * connections table.
 *
 * Returned `accessToken` / `refreshToken` are intentionally EXCLUDED from
 * the projection so encrypted blobs never cross the server-client
 * boundary.
 */
export async function listConnectedLocations(): Promise<
  ConnectedLocationView[]
> {
  await requireAdminOrManager();

  const rows = await prisma.ghlLocation.findMany({
    orderBy: { installedAt: "desc" },
    select: {
      id: true,
      locationId: true,
      name: true,
      companyId: true,
      scopes: true,
      installedAt: true,
      lastSyncAt: true,
      tokenExpiresAt: true,
      refreshToken: true,
      _count: { select: { projects: true, clients: true } },
    },
  });

  const now = Date.now();

  return rows.map((r) => ({
    id: r.id,
    locationId: r.locationId,
    name: r.name,
    companyId: r.companyId,
    scopes: r.scopes,
    installedAt: r.installedAt,
    lastSyncAt: r.lastSyncAt,
    expiringSoon: r.tokenExpiresAt.getTime() - now < EXPIRING_SOON_MS,
    hasRefreshToken: Boolean(r.refreshToken),
    projectCount: r._count.projects,
    clientCount: r._count.clients,
  }));
}

/**
 * Hard-deletes a GhlLocation row. Any Project / Client that referenced
 * it gets their FK set to NULL via the `onDelete: SetNull` rule in the
 * Prisma schema — they keep working, they just lose the CRM link.
 */
export async function disconnectLocation(locationId: string): Promise<void> {
  await requireAdminOrManager();
  await prisma.ghlLocation.delete({ where: { locationId } });
  revalidatePath(SETTINGS_PATH);
}
