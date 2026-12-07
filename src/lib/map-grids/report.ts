// Map grids on the client's report (/r/, /my-report, the previews). Reads through tenantDb(agencyId)
// like the rest of the report, and returns only what an end client may see (forClientView).
import { tenantDb } from "@/lib/tenant/db";
import { agencyHasMapGrids } from "./feature";
import { buildMapGridView, viewRunInclude } from "./read";
import { forClientView } from "./client-view";
import type { MapGridView } from "./types";

/**
 * The client's platform grids that have a scan to show: After = the newest DONE scan up to `until`
 * (a past or published month passes that month's end; the live report passes nothing = latest),
 * Before = that geometry's baseline. Empty when the agency has map grids off or the client isn't its.
 */
export async function readReportMapGrids(agencyId: string, clientAccountId: string, until?: Date): Promise<MapGridView[]> {
  if (!(await agencyHasMapGrids(agencyId))) return [];
  const grids = await tenantDb(agencyId).mapGrid.findMany({
    where: { clientAccountId },
    orderBy: { createdAt: "asc" },
    include: { runs: { where: { source: "PLATFORM" }, orderBy: { ranAt: "desc" }, include: viewRunInclude } },
  });
  const now = new Date();
  return grids
    .map((g) => buildMapGridView(g, g.runs, { includeCompetitors: false, until, now }))
    .filter((v) => v.keywordsView.some((k) => k.latest))
    .map(forClientView);
}

/** The last instant of a YYYY-MM month (UTC). */
export function endOfMonthUtc(month: string): Date {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 1) - 1);
}
