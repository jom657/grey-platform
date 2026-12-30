"use client";

// Every client's latest map points together, by how high the client ranks there. Pick a band to read it.
import { useState } from "react";
import { BAND_CELL, BAND_LEGEND, type RankBand } from "@/components/map-grids/bands";
import type { BandCounts } from "@/lib/tool-pages/map-insights";
import { cn } from "@/lib/utils";

const SAYS: Record<RankBand, string> = {
  top3: "in the top 3, where most people look",
  top10: "in spots 4 to 10",
  top20: "in spots 11 to 20",
  none: "not in the first 20 results",
};

export function MapCoverage({ bands }: { bands: BandCounts }) {
  const [picked, setPicked] = useState<RankBand | null>(null);
  const total = bands.top3 + bands.top10 + bands.top20 + bands.none;
  if (total === 0) return null;
  const shown = BAND_LEGEND.filter((b) => bands[b.band] > 0);
  const n = (v: number) => v.toLocaleString("en-US");
  return (
    <section aria-label="Map points by rank" className="rounded-2xl border border-border bg-card p-4 sm:p-5">
      <h2 className="text-lg font-semibold tracking-tight text-foreground">
        Your clients are in the top 3 at {Math.round((bands.top3 / total) * 100)}% of map points
      </h2>
      <p className="min-h-5 text-sm tabular-nums text-muted-foreground" aria-live="polite">
        {picked ? `${n(bands[picked])} of ${n(total)} points are ${SAYS[picked]}` : `${n(total)} points checked in the latest scans, one for each keyword`}
      </p>
      <div aria-hidden className="mt-4 flex h-4 gap-0.5" onPointerLeave={() => setPicked(null)}>
        {shown.map((b) => (
          <span
            key={b.band}
            onPointerEnter={() => setPicked(b.band)}
            style={{ flexGrow: bands[b.band] }}
            className={cn("min-w-1 basis-0 transition-opacity duration-150 first:rounded-l-md last:rounded-r-md", BAND_CELL[b.band], picked && picked !== b.band && "opacity-30")}
          />
        ))}
      </div>
      <div role="group" aria-label="Rank" className="-mx-2 mt-2 flex flex-wrap gap-1">
        {shown.map((b) => (
          <button
            key={b.band}
            type="button"
            aria-pressed={picked === b.band}
            onClick={() => setPicked(picked === b.band ? null : b.band)}
            className={cn(
              "inline-flex h-8 items-center gap-2 rounded-full px-2.5 text-sm font-medium text-foreground outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
              picked === b.band && "bg-secondary hover:bg-secondary",
            )}
          >
            <span aria-hidden className={cn("size-2.5 rounded-[3px]", BAND_CELL[b.band])} />
            {b.label}
            <span className="tabular-nums text-muted-foreground">{Math.round((bands[b.band] / total) * 100)}%</span>
          </button>
        ))}
      </div>
    </section>
  );
}

/** A client's latest map, small enough for its row: north at the top, one square per point. */
export function MiniMap({ size, bands, label }: { size: number; bands: RankBand[]; label: string }) {
  return (
    <span role="img" aria-label={label} title={label} style={{ gridTemplateColumns: `repeat(${size}, minmax(0, 1fr))` }} className="grid size-9 shrink-0 @xl:size-11 gap-px">
      {bands.map((b, i) => <span key={i} className={cn("rounded-[2px]", BAND_CELL[b])} />)}
    </span>
  );
}
