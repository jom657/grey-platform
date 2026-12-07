import type { MapGridView } from "./types";

/** Grids with at least one keyword scanned: what the Overview summary and the Map Tracker tab show. */
export function gridsWithScans(grids: MapGridView[] | null | undefined): MapGridView[] {
  return (grids ?? []).filter((g) => g.keywordsView.some((k) => k.latest));
}

/** True when at least one grid has a scan to show (the Map Tracker tab is hidden otherwise). */
export function hasMapScans(grids: MapGridView[] | null | undefined): boolean {
  return gridsWithScans(grids).length > 0;
}
