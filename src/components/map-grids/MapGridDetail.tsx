import { MapGridHeatmap } from "./MapGridHeatmap";
import { gridsWithScans } from "@/lib/map-grids/scans";
import type { MapGridView } from "@/lib/map-grids/types";

/** The Map Tracker body: one heatmap per grid that has a scan (competitors only when the view carries them). */
export function MapGridDetail({ grids, competitorsNote }: { grids: MapGridView[] | undefined; competitorsNote?: string }) {
  const shown = gridsWithScans(grids);
  if (shown.length === 0) return null;
  return (
    <div className="divide-y divide-border/60">
      {shown.map((grid) => (
        <div key={grid.gridId} className="py-4 first:pt-1">
          <div className="mb-3 min-w-0">
            <h3 className="truncate text-[15px] font-semibold text-foreground">{grid.label}</h3>
            <p className="truncate text-[12.5px] text-muted-foreground">
              {grid.businessName}
              {grid.address ? `, ${grid.address}` : ""} · {grid.gridSize}×{grid.gridSize} points, {grid.radiusMiles} mi
            </p>
          </div>
          <MapGridHeatmap grid={grid} competitorsNote={competitorsNote} />
        </div>
      ))}
    </div>
  );
}
