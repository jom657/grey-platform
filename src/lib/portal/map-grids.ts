import { tenantDb } from "@/lib/tenant/db";
import { agencyHasMapGrids } from "@/lib/map-grids/feature";
import { buildMapGridView, viewRunInclude } from "@/lib/map-grids/read";
import type { MapGridView } from "@/lib/map-grids/types";

/** The agency's grids for one of its clients; null when the client isn't the agency's. Competitors included (agency staff). */
export async function getPortalMapGrids(agencyId: string, clientId: string): Promise<MapGridView[] | null> {
  const db = tenantDb(agencyId);
  const client = await db.clientAccount.findFirst({ where: { id: clientId }, select: { id: true } });
  if (!client) return null;
  if (!(await agencyHasMapGrids(agencyId))) return [];
  const grids = await db.mapGrid.findMany({
    where: { clientAccountId: clientId },
    orderBy: { createdAt: "asc" },
    include: { runs: { where: { source: "PLATFORM" }, orderBy: { ranAt: "desc" }, include: viewRunInclude } },
  });
  const now = new Date();
  return grids.map((g) => buildMapGridView(g, g.runs, { includeCompetitors: true, now }));
}
