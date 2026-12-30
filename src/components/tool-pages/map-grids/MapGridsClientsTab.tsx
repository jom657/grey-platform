"use client";

// The Clients tab of the portal's Map grids page: how much of every client's map is in the top 3, then
// one row per ACTIVE client with its latest map as a small picture. A row opens that client's
// MapGridPanel right under it (with one client it starts open), with the portal's grid actions bound to the client exactly as on the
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
import type { MapInsights } from "@/lib/tool-pages/map-insights";
import { avgRankLabel } from "@/components/map-grids/bands";
import { cn } from "@/lib/utils";
import { formatRunTime, ToolClientsTable, type ToolColumn } from "../ToolClientsTable";
import { MapCoverage, MiniMap } from "./MapCoverage";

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
    // w-0 min-w-full: a long name or keyword must not stretch the table.
    <div className="w-0 min-w-full whitespace-normal py-3">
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
  insights,
  canWrite,
  canRunNow,
}: {
  paged: Paged<ToolClientRow>;
  insights?: MapInsights;
  canWrite: boolean;
  canRunNow: boolean;
}) {
  const [open, setOpen] = useState<string | null>(paged.items.length === 1 && (canWrite || paged.items[0].status !== "setup") ? paged.items[0].clientAccountId : null);
  const toggle = (r: ToolClientRow) => setOpen((cur) => (cur === r.clientAccountId ? null : r.clientAccountId));
  const of = (row: ToolClientRow) => insights?.byClient[row.clientAccountId];

  const columns: ToolColumn[] = [
    {
      key: "top3",
      label: "In top 3",
      sortValue: (row) => of(row)?.top3 ?? null,
      className: "whitespace-nowrap max-sm:pl-1! max-sm:pr-0!",
      cell: (row) => {
        const i = of(row);
        if (!i) return <span className="text-muted-foreground">-</span>;
        return (
          <span className="flex flex-col items-start gap-1 sm:flex-row sm:items-center sm:gap-3">
            <MiniMap size={i.map.size} bands={i.map.bands} label={`Latest map for "${i.map.keyword}"`} />
            <span>
              <span className="block text-base font-semibold tabular-nums text-foreground">{i.top3}%</span>
              {i.before === null ? null : (
                <span className={cn("hidden text-xs tabular-nums @xl:block", i.top3 > i.before ? "text-good" : i.top3 < i.before ? "text-bad" : "text-muted-foreground")}>
                  {i.top3 === i.before ? "Same as before" : `${i.top3 > i.before ? "Up" : "Down"} from ${i.before}%`}
                </span>
              )}
            </span>
          </span>
        );
      },
    },
    {
      key: "rank",
      label: "Average rank",
      // Best rank first.
      sortValue: (row) => (of(row) ? -of(row)!.avgRank : null),
      // Hidden by the table's own width, not the screen's: the sidebar takes part of the screen.
      className: "hidden whitespace-nowrap tabular-nums @min-[1000px]:table-cell",
      cell: (row) => (of(row) ? avgRankLabel(of(row)!.avgRank) : <span className="text-muted-foreground">-</span>),
    },
    {
      key: "last",
      label: "Last scan",
      sortValue: (row) => (row.last ? Date.parse(row.last) : null),
      className: "hidden whitespace-nowrap text-muted-foreground @min-[740px]:table-cell",
      cell: (row) => formatRunTime(row.last),
    },
    {
      key: "next",
      label: "Next scan",
      sortValue: (row) => (row.next ? -Date.parse(row.next) : null),
      className: "hidden whitespace-nowrap text-muted-foreground @min-[1148px]:table-cell",
      cell: (row) => formatRunTime(row.next),
    },
  ];

  return (
    <div className="space-y-4">
      {insights ? <MapCoverage bands={insights.bands} /> : null}
      <ToolClientsTable
        rows={paged.items}
        columns={columns}
        opensInPlace
        canWrite={canWrite}
        canRunNow={false}
        onOpen={(r) => (r.status === "setup" && !canWrite ? undefined : toggle(r))}
        settingsButton={false}
        expandedKey={open}
        renderExpanded={(r) => <ClientGrids row={r} canWrite={canWrite} canRunNow={canRunNow} />}
        rowActions={(r) =>
          r.status !== "setup" || !canWrite ? null : (
            <Button size="sm" variant="outline" className="hidden @xl:inline-flex" aria-expanded={open === r.clientAccountId} onClick={() => toggle(r)}>
              {open === r.clientAccountId ? "Close" : "Set up a grid"}
            </Button>
          )
        }
      />
    </div>
  );
}
