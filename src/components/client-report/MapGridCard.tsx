import { MapGridDetail } from "@/components/map-grids/MapGridDetail";
import { hasMapScans } from "@/lib/map-grids/scans";
import type { MapGridView } from "@/lib/map-grids/types";

/** Map rankings in full (the PDF): read-only heatmaps of the period's scan vs the first one. Nothing when there are no scans. */
export function MapGridCard({ grids }: { grids: MapGridView[] | undefined }) {
  if (!hasMapScans(grids)) return null;
  return (
    <section className="max-w-[980px] border-t border-border pt-8">
      <h2 className="text-lg font-semibold text-foreground">Map rankings</h2>
      <p className="mb-3 text-sm text-muted-foreground">How you rank on Google Maps around each location</p>
      <MapGridDetail grids={grids} />
    </section>
  );
}
