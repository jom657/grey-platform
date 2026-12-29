"use client";

// The Clients tab of the portal's Map grids page: one row per ACTIVE client with its grid count and
// last / next scan. "View grids" (or "Set up a grid" when it has none) opens that client's
// MapGridPanel right under its row, with the portal's grid actions bound to the client exactly as on the
// client page. A team MEMBER is read-only (canEdit false hides every write button).
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { MapGridPanel } from "@/components/map-grids/MapGridPanel";
import { getPortalMapGridsPanel, type PortalMapGridsPanel } from "@/actions/portal-tools/map-grids";
import {
  deletePortalMapGrid,
  getPortalClientMapGrids,
  locatePortalMapGridBusiness,
  runPortalMapGridNow,
  savePortalMapGrid,
  setPortalMapGridActive,
} from "@/actions/portal-map-grids";
import { portalErrorText, type Paged, type ToolClientRow } from "@/lib/tool-pages/types";
import { ToolClientsTable } from "../ToolClientsTable";

function ClientGrids({ row, canWrite, canRunNow }: { row: ToolClientRow; canWrite: boolean; canRunNow: boolean }) {
  const clientId = row.clientAccountId;
  const [state, setState] = useState<{ loading: true } | { loading: false; panel: PortalMapGridsPanel | null; failed: boolean }>({ loading: true });

  useEffect(() => {
    let live = true;
    getPortalMapGridsPanel(clientId)
      .then((panel) => live && setState({ loading: false, panel, failed: false }))
      .catch(() => live && setState({ loading: false, panel: null, failed: true }));
    return () => {
      live = false;
    };
  }, [clientId]);

  if (state.loading) return <p className="text-sm text-muted-foreground">Loading grids…</p>;
  if (!state.panel) {
    return <p className="text-sm text-muted-foreground">{state.failed ? portalErrorText("other") : "These grids aren't available."}</p>;
  }
  return (
    <div className="space-y-2">
      <h2 className="text-sm font-semibold text-foreground">{row.businessName}</h2>
      <MapGridPanel
        initialGrids={state.panel.grids}
        canEdit={canWrite}
        canRunNow={canRunNow}
        gbpLocations={state.panel.locations}
        competitorsNote="Not shown to the client."
        actions={{
          load: getPortalClientMapGrids.bind(null, clientId),
          locate: locatePortalMapGridBusiness.bind(null, clientId),
          save: savePortalMapGrid.bind(null, clientId),
          setActive: setPortalMapGridActive.bind(null, clientId),
          remove: deletePortalMapGrid.bind(null, clientId),
          runNow: runPortalMapGridNow.bind(null, clientId),
        }}
      />
    </div>
  );
}

export function MapGridsClientsTab({
  paged,
  canWrite,
  canRunNow,
}: {
  paged: Paged<ToolClientRow>;
  canWrite: boolean;
  canRunNow: boolean;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const toggle = (r: ToolClientRow) => setOpen((cur) => (cur === r.clientAccountId ? null : r.clientAccountId));

  return (
    <div className="space-y-4">
      <ToolClientsTable
        rows={paged.items}
        canWrite={canWrite}
        canRunNow={false}
        onOpen={(r) => (r.status === "setup" && !canWrite ? undefined : toggle(r))}
        settingsButton={false}
        expandedKey={open}
        renderExpanded={(r) => <ClientGrids row={r} canWrite={canWrite} canRunNow={canRunNow} />}
        rowActions={(r) =>
          r.status === "setup" && !canWrite ? null : (
            <Button size="sm" variant="outline" aria-expanded={open === r.clientAccountId} onClick={() => toggle(r)}>
              {r.status === "setup" ? (open === r.clientAccountId ? "Close" : "Set up a grid") : open === r.clientAccountId ? "Hide grids" : "View grids"}
            </Button>
          )
        }
      />
    </div>
  );
}
