"use server";

// Read actions for the Map grids tool page (/portal/tools/map-grids). Reads use portalAuth() (a team
// MEMBER may read). The writes (set up, edit, pause, delete, Run now) are the existing portal grid
// actions in src/actions/portal-map-grids.ts, bound to a client by the page; nothing here writes.
import { portalAuth } from "@/lib/auth";
import { portalMayRunNow } from "@/lib/agencies/features";
import { tenantDb } from "@/lib/tenant/db";
import { agencyHasMapGrids } from "@/lib/map-grids/feature";
import { loadTeamGbpPicks } from "@/lib/agencies/team-portal";
import { getPortalMapGridLocations, getPortalMapGrids } from "@/lib/portal/map-grids";
import type { MapGridView } from "@/lib/map-grids/types";
import { loadMapGridsPage, type MapGridsPageData, type MapGridsTab } from "@/lib/tool-pages/map-grids";

export type PortalMapGridsPage =
  | { featureOn: false }
  | {
      featureOn: true;
      tab: MapGridsTab;
      canRunNow: boolean;
      canWrite: boolean;
      data: MapGridsPageData;
    };

/** The page's data for the session's agency. Clients is the default tab; there is no To review tab. */
export async function getPortalMapGridsPage(rawTab?: string, rawPage?: string): Promise<PortalMapGridsPage> {
  const me = await portalAuth();
  if (!me) throw new Error("Please sign in again.");
  if (!(await agencyHasMapGrids(me.agencyId))) return { featureOn: false };
  const page = Number.parseInt(rawPage ?? "", 10) || 1;
  const tab: MapGridsTab = rawTab === "history" ? "history" : "clients";
  const data = await loadMapGridsPage(me.agencyId, tab, page, { rawErrors: me.viewer === "team" });
  return {
    featureOn: true,
    tab,
    canWrite: me.canWrite,
    // Same gate as the client page: the team's Run now switch (a team viewer always may).
    canRunNow: me.canWrite && (await portalMayRunNow(me, "map-grids")),
    data,
  };
}

export type PortalMapGridsPanel = {
  grids: MapGridView[];
  locations: { name: string; title: string; address: string | null; placeId: string | null }[];
};

/**
 * One client's grids and Business Profile picks for the page's expanded row; null when the client
 * isn't the agency's active client or the tool is off. A team viewer gets the team picker with place
 * ids, agency staff their linked locations (as on the client page).
 */
export async function getPortalMapGridsPanel(clientAccountId: string): Promise<PortalMapGridsPanel | null> {
  const me = await portalAuth();
  if (!me) throw new Error("Please sign in again.");
  if (typeof clientAccountId !== "string" || !clientAccountId) return null;
  const owned = await tenantDb(me.agencyId).clientAccount.findFirst({
    where: { id: clientAccountId, status: "ACTIVE" },
    select: { id: true },
  });
  if (!owned || !(await agencyHasMapGrids(me.agencyId))) return null;
  const team = me.viewer === "team";
  const [grids, locations] = await Promise.all([
    getPortalMapGrids(me.agencyId, clientAccountId, { rawErrors: team }),
    team ? loadTeamGbpPicks(clientAccountId) : getPortalMapGridLocations(me.agencyId, clientAccountId),
  ]);
  return grids ? { grids, locations } : null;
}
