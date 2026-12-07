import { MapGridHeatmap } from "@/components/map-grids/MapGridHeatmap";
import type { MapGridView } from "@/lib/map-grids/types";

/** Map rankings on the Overview: read-only heatmaps of the period's scan vs the first one. Nothing when there are no grids. */
export function MapGridCard({ grids }: { grids: MapGridView[] | undefined }) {
  if (!grids || grids.length === 0) return null;
  return (
    <section className="max-w-[980px] border-t border-border pt-8">
      <h2 className="text-lg font-semibold text-foreground">Map rankings</h2>
      <p className="mb-3 text-sm text-muted-foreground">How you rank on Google Maps around each location</p>
      <div className="divide-y divide-border/60">
        {grids.map((grid) => (
          <div key={grid.gridId} className="py-4 first:pt-1">
            <div className="mb-3 min-w-0">
              <h3 className="truncate text-[15px] font-semibold text-foreground">{grid.label}</h3>
              <p className="truncate text-[12.5px] text-muted-foreground">
                {grid.businessName}
                {grid.address ? `, ${grid.address}` : ""} · {grid.gridSize}×{grid.gridSize} points, {grid.radiusMiles} mi
              </p>
            </div>
            <MapGridHeatmap grid={grid} />
          </div>
        ))}
      </div>
    </section>
  );
}
