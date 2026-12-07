"use client";

import { useState } from "react";
import { Star } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatGridChange } from "@/lib/seo-utils/format";
import type { GridSnapshot, MapGridView } from "@/lib/map-grids/types";
import { avgRankLabel, BAND_CELL, BAND_LEGEND, rankBand, rankLabel, snapshotChange } from "./bands";

export { rankBand } from "./bands";

const GRID_COLS: Record<number, string> = { 3: "grid-cols-3", 5: "grid-cols-5", 7: "grid-cols-7" };

/**
 * One Map rank grid, display only: keyword picker, Before / After switch, the N×N heatmap
 * (row 0 north, west to east, centre ringed), stats and, when `grid.competitors` is non-null,
 * "Who beats you most". Used by the project Analytics card, the portal and the client report.
 */
export function MapGridHeatmap({ grid, competitorsNote }: { grid: MapGridView; competitorsNote?: string }) {
  const [kwIndex, setKwIndex] = useState(0);
  const [showBefore, setShowBefore] = useState(false);
  const view = grid.keywordsView[Math.min(kwIndex, grid.keywordsView.length - 1)];
  if (!view) return null;

  const latest = view.latest;
  const before = view.before;
  const onBefore = showBefore && !!before;
  const shown: GridSnapshot | null = onBefore ? before : latest;
  const size = grid.gridSize;
  const centre = Math.floor((size * size) / 2);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {grid.keywordsView.length > 1 ? (
          <div className="flex min-w-0 flex-wrap gap-1.5" role="group" aria-label="Keyword">
            {grid.keywordsView.map((k, i) => (
              <button
                key={k.keyword}
                type="button"
                onClick={() => setKwIndex(i)}
                aria-pressed={i === kwIndex}
                className={cn(
                  "max-w-full truncate rounded-full px-3 py-1 text-[12.5px] ring-1 ring-inset transition-colors",
                  i === kwIndex
                    ? "bg-foreground text-background ring-foreground"
                    : "bg-card text-muted-foreground ring-border hover:text-foreground"
                )}
              >
                {k.keyword}
              </button>
            ))}
          </div>
        ) : (
          <p className="min-w-0 truncate text-[13px] font-medium text-foreground">&ldquo;{view.keyword}&rdquo;</p>
        )}

        {latest && (
          <div className="flex flex-col items-end gap-1">
            <div className="inline-flex rounded-lg bg-muted p-0.5 text-[13px]" role="group" aria-label="Show scan">
              {(["Before", "After"] as const).map((label) => {
                const isBefore = label === "Before";
                const active = isBefore ? onBefore : !onBefore;
                return (
                  <button
                    key={label}
                    type="button"
                    disabled={isBefore && !before}
                    aria-pressed={active}
                    onClick={() => setShowBefore(isBefore)}
                    className={cn(
                      "rounded-md px-3 py-1 transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                      active ? "bg-card font-medium text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            {!before && <span className="text-[11.5px] text-muted-foreground">Before appears after the second scan</span>}
          </div>
        )}
      </div>

      {!shown ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-[13px] text-muted-foreground">
          No scan for this keyword yet.
        </p>
      ) : (
        <>
          <div className="mx-auto w-full max-w-[24rem]">
            <p className="text-center text-[11px] font-semibold text-muted-foreground" aria-hidden>N</p>
            <div className="flex items-center gap-1.5">
              <span className="w-3 shrink-0 text-center text-[11px] font-semibold text-muted-foreground" aria-hidden>W</span>
              <div
                className={cn("grid min-w-0 flex-1 gap-1 sm:gap-1.5", GRID_COLS[size] ?? "grid-cols-7")}
                role="img"
                aria-label={`${onBefore ? "Before" : "Latest"} map rank grid for ${view.keyword}: average rank ${avgRankLabel(shown.avgRank)}, ${shown.top3} of ${shown.ranks.length} points in the top 3`}
              >
                {shown.ranks.map((rank, i) => (
                  <span
                    key={i}
                    aria-hidden
                    className={cn(
                      "flex aspect-square min-w-0 items-center justify-center rounded-full text-[10.5px] font-semibold leading-none tabular-nums transition-colors duration-300 motion-reduce:transition-none sm:text-xs",
                      BAND_CELL[rankBand(rank)],
                      i === centre && "ring-2 ring-foreground ring-offset-2 ring-offset-card"
                    )}
                  >
                    {rankLabel(rank)}
                  </span>
                ))}
              </div>
              <span className="w-3 shrink-0 text-center text-[11px] font-semibold text-muted-foreground" aria-hidden>E</span>
            </div>
            <p className="text-center text-[11px] font-semibold text-muted-foreground" aria-hidden>S</p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11.5px] text-muted-foreground">
            {BAND_LEGEND.map((b) => (
              <span key={b.band} className="inline-flex items-center gap-1.5">
                <i className={cn("h-2.5 w-2.5 rounded-full", BAND_CELL[b.band])} aria-hidden />
                {b.label}
              </span>
            ))}
            <span className="inline-flex items-center gap-1.5">
              <i className="h-2.5 w-2.5 rounded-full ring-2 ring-foreground ring-offset-1 ring-offset-card" aria-hidden />
              Business
            </span>
          </div>

          <Stats shown={shown} latest={latest} before={before} onBefore={onBefore} />
        </>
      )}

      {grid.competitors && grid.competitors.length > 0 && (
        <div className="border-t border-border/60 pt-4">
          <h4 className="text-[13px] font-semibold">Who beats you most</h4>
          <p className="mt-0.5 text-[12px] text-muted-foreground">
            Businesses in the top 3 ahead of this one, by grid points, in the latest scan.
            {competitorsNote ? ` ${competitorsNote}` : ""}
          </p>
          <ul className="mt-3 space-y-1.5">
            {grid.competitors.map((c, i) => (
              <li key={`${i}-${c.title}`} className="flex items-baseline gap-3 text-[13px]">
                <span className="min-w-0 flex-1 truncate font-medium" title={c.title}>{c.title}</span>
                {c.rating != null && (
                  <span className="inline-flex shrink-0 items-center gap-1 text-[12px] tabular-nums text-muted-foreground">
                    <Star className="h-3 w-3 fill-amber-400 text-amber-400" aria-hidden />
                    {c.rating.toFixed(1)}
                    {c.reviews != null && ` (${c.reviews})`}
                  </span>
                )}
                <span className="shrink-0 text-[12px] tabular-nums text-muted-foreground">ahead on {c.beatsInTop3}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function shortDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function Stats({
  shown,
  latest,
  before,
  onBefore,
}: {
  shown: GridSnapshot;
  latest: GridSnapshot | null;
  before: GridSnapshot | null;
  onBefore: boolean;
}) {
  const change = latest ? snapshotChange(latest, before) : null;
  const label = change ? formatGridChange(change) : null;
  return (
    <div>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat term="Avg rank" value={avgRankLabel(shown.avgRank)} />
        <Stat term="Top-3 points" value={`${shown.top3} of ${shown.ranks.length}`} />
        <Stat term="Share of Local Voice" value={`${Math.round(shown.solv)}%`} />
        <div className="rounded-xl bg-muted/60 px-3 py-2.5">
          <dt className="text-[11.5px] text-muted-foreground">Change vs Before</dt>
          <dd className="mt-0.5 leading-tight tabular-nums">
            {label ? (
              <>
                <span
                  className={cn(
                    "block text-[15px] font-semibold",
                    label.tone === "good" && "text-good",
                    label.tone === "bad" && "text-bad",
                    label.tone === "flat" && "text-muted-foreground"
                  )}
                >
                  {label.rank}
                </span>
                <span className="text-[11.5px] text-muted-foreground">{label.top3}</span>
              </>
            ) : (
              <span className="block text-[15px] font-semibold text-muted-foreground">-</span>
            )}
          </dd>
        </div>
      </dl>
      <p className="mt-2 text-[11.5px] text-muted-foreground">
        {onBefore ? "Before" : "Latest"} scan {shortDay(shown.ranAt)}
        {!onBefore && before ? ` · Before ${shortDay(before.ranAt)}` : ""}
      </p>
    </div>
  );
}

function Stat({ term, value }: { term: string; value: string }) {
  return (
    <div className="rounded-xl bg-muted/60 px-3 py-2.5">
      <dt className="text-[11.5px] text-muted-foreground">{term}</dt>
      <dd className="mt-0.5 text-[15px] font-semibold leading-tight tabular-nums text-foreground">{value}</dd>
    </div>
  );
}
