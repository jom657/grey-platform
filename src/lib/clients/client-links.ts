// Linked accounts per client for the Clients list, from active, unreleased data source ids
// (same rule as Analytics and the setup checklist). Team reads use prisma; portal reads pass the
// agency id and go through tenantDb, so another agency's client reads as nothing.
import prisma from "@/lib/prisma";
import { tenantDb } from "@/lib/tenant/db";
import { platformLinks, STORE_CLIENT_SELECT, toStoreClient, type StoreClientRow } from "@/lib/analytics-store/read";
import type { PlatformLinks } from "@/lib/analytics/types";

export async function clientLinksById(ids: string[], agencyId: string | null): Promise<Map<string, PlatformLinks>> {
  const out = new Map<string, PlatformLinks>();
  if (!ids.length) return out;
  const args = { where: { id: { in: ids } }, select: STORE_CLIENT_SELECT };
  const rows = (agencyId ? await tenantDb(agencyId).clientAccount.findMany(args) : await prisma.clientAccount.findMany(args)) as StoreClientRow[];
  for (const r of rows) out.set(r.id, platformLinks(toStoreClient(r, 0)));
  return out;
}

/** Same, but a failed read leaves the column empty instead of failing the list. */
export async function clientLinksOrEmpty(ids: string[], agencyId: string | null): Promise<Map<string, PlatformLinks>> {
  try {
    return await clientLinksById(ids, agencyId);
  } catch (err) {
    console.error("[clients] linked accounts read failed:", err instanceof Error ? err.message : "error");
    return new Map();
  }
}
