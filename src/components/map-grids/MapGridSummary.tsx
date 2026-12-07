import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatGridChange } from "@/lib/seo-utils/format";
import { gridsWithScans } from "@/lib/map-grids/scans";
import type { MapGridView } from "@/lib/map-grids/types";
import { avgRankLabel, snapshotChange } from "./bands";

type More = { href: string } | { onClick: () => void };

const TONE: Record<string, string> = {
  good: "text-emerald-700 dark:text-emerald-400",
  bad: "text-rose-700 dark:text-rose-400",
  flat: "text-muted-foreground",
};

/**
 * Map rankings in brief for an Overview: per grid, each keyword's average rank, points in the top 3 and the
 * change since the first scan, with a link to the Map Tracker tab for the heatmaps. Only grids with a scan
 * are listed; nothing renders without one. Client-safe (reads no competitors, errors or cost).
 */
export function MapGridSummary({ grids, more, className }: { grids: MapGridView[] | undefined; more?: More; className?: string }) {
  const shown = gridsWithScans(grids);
  if (shown.length === 0) return null;
  const moreLabel = (
    <>
      See Map Tracker <ChevronRight className="h-3.5 w-3.5" aria-hidden />
    </>
  );
  const moreClass = "inline-flex min-h-[44px] items-center gap-0.5 text-sm font-medium text-muted-foreground hover:text-foreground";
  return (
    <section className={cn("min-w-0", className)} aria-labelledby="map-summary-title">
      <div className="flex flex-wrap items-end justify-between gap-x-4">
        <div className="min-w-0">
          <h2 id="map-summary-title" className="text-lg font-semibold text-foreground">Map rankings</h2>
          <p className="text-sm text-muted-foreground">How you rank on Google Maps around each location</p>
        </div>
        {more &&
          ("href" in more ? (
            <Link href={more.href} className={moreClass}>{moreLabel}</Link>
          ) : (
            <button type="button" onClick={more.onClick} className={moreClass}>{moreLabel}</button>
          ))}
      </div>
      <div className="mt-2 divide-y divide-border/60">
        {shown.map((grid) => (
          <div key={grid.gridId} className="py-3 first:pt-1">
            {shown.length > 1 && <h3 className="mb-1.5 truncate text-[14px] font-semibold text-foreground">{grid.label}</h3>}
            <table className="w-full table-fixed text-[13px]">
              <thead>
                <tr className="text-left text-[11.5px] text-muted-foreground">
                  <th scope="col" className="w-[40%] pb-1 font-medium">Keyword</th>
                  <th scope="col" className="pb-1 text-right font-medium">Avg rank</th>
                  <th scope="col" className="pb-1 text-right font-medium">Top 3</th>
                  <th scope="col" className="pb-1 text-right font-medium">Since first scan</th>
                </tr>
              </thead>
              <tbody>
                {grid.keywordsView.map((k) => {
                  if (!k.latest) return null;
                  const change = snapshotChange(k.latest, k.before);
                  const label = change ? formatGridChange(change) : null;
                  return (
                    <tr key={k.keyword} className="border-t border-border/40">
                      <th scope="row" className="truncate py-1.5 pr-2 text-left font-normal text-foreground">{k.keyword}</th>
                      <td className="py-1.5 text-right font-semibold tabular-nums text-foreground">{avgRankLabel(k.latest.avgRank)}</td>
                      <td className="py-1.5 text-right tabular-nums text-foreground">
                        {k.latest.top3}/{k.latest.ranks.length}
                      </td>
                      <td className={cn("py-1.5 text-right tabular-nums", label ? TONE[label.tone] : "text-muted-foreground")}>
                        {label ? label.rank : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </section>
  );
}
