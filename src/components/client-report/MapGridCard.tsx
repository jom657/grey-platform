import { MapGridHeatmap } from "@/components/map-grids/MapGridHeatmap";
import { fmtDate } from "./format";
import type { ClientReport } from "@/lib/reports/client-report";

/** Map rankings: read-only heatmaps of the month's scans first, then any tracked locations as labels. */
export function MapGridCard({ report }: { report: ClientReport }) {
  const g = report.mapGrid;
  if (!g || (g.grids.length === 0 && g.links.length === 0)) return null;
  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <h2 className="text-lg font-semibold text-foreground">Map rankings</h2>
      <p className="mb-3 text-sm text-muted-foreground">How you rank on Google Maps around each location</p>
      {g.grids.length > 0 && (
        <div className="divide-y divide-border/60">
          {g.grids.map((grid) => (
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
      )}
      {g.links.length > 0 && (
        <ul className="divide-y divide-border/60 text-sm">
          {g.links.map((l) => (
            <li key={l.id} className="flex items-center justify-between py-2">
              {l.url ? (
                <a href={l.url} target="_blank" rel="noopener noreferrer" className="font-medium text-[color:var(--report-accent)] underline-offset-2 hover:underline">
                  {l.label}
                </a>
              ) : (
                <span className="font-medium text-foreground">{l.label}</span>
              )}
              <span className="text-muted-foreground">
                {l.keywordCount} {l.keywordCount === 1 ? "keyword" : "keywords"} tracked, checked {fmtDate(l.ranAt)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
