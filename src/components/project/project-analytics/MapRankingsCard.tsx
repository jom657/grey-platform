"use client";

import { useEffect, useMemo, useState } from "react";
import { MapPin, Star } from "lucide-react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { getProjectMapRankings, type ProjectMapRankings } from "@/actions/seo-utils";
import {
  deleteProjectMapGrid,
  getProjectMapGrids,
  locateProjectMapGridBusiness,
  runProjectMapGridNow,
  saveProjectMapGrid,
  setProjectMapGridActive,
} from "@/actions/map-grids";
import { MapGridPanel, type MapGridActions } from "@/components/map-grids/MapGridPanel";
import type { KeywordRow } from "@/lib/seo-utils/grid-summary";
import { formatGridChange } from "@/lib/seo-utils/format";
import { shortDate } from "./summary-format";

type ProjectGrids = Awaited<ReturnType<typeof getProjectMapGrids>>;

/**
 * Map rankings: the platform's Map rank grids (when the agency has the feature) above the
 * Google Maps grid rankings imported from SEO Utils. Renders nothing when neither exists
 * (CLIENT users see grids only once one exists; team roles get the set-up empty state).
 */
export function MapRankingsCard({ projectId }: { projectId: string }) {
  const [grids, setGrids] = useState<ProjectGrids | null>(null);

  useEffect(() => {
    let cancelled = false;
    getProjectMapGrids(projectId)
      .then((r) => !cancelled && setGrids(r))
      .catch(() => !cancelled && setGrids(null));
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const actions = useMemo<MapGridActions>(
    () => ({
      load: async () => (await getProjectMapGrids(projectId)).grids,
      locate: (input) => locateProjectMapGridBusiness(projectId, input),
      save: (input, gridId) => saveProjectMapGrid(projectId, input, gridId),
      setActive: (gridId, active) => setProjectMapGridActive(projectId, gridId, active),
      remove: (gridId) => deleteProjectMapGrid(projectId, gridId),
      runNow: (gridId) => runProjectMapGridNow(projectId, gridId),
    }),
    [projectId]
  );

  const showGrids = !!grids?.enabled && (grids.grids.length > 0 || grids.canEdit);

  return (
    <>
      {showGrids && grids && (
        <MapGridPanel
          initialGrids={grids.grids}
          canEdit={grids.canEdit}
          gbpLocations={grids.gbpLocations}
          actions={actions}
          competitorsNote="Team only."
        />
      )}
      <SeoUtilsMapRankings projectId={projectId} />
    </>
  );
}

/**
 * Google Maps grid rankings from SEO Utils (imported nightly). Renders nothing
 * until a grid report is linked to this project's client on Tools → SEO Utils.
 * Compares to the previous run and to about a month earlier, whatever the
 * Week / Month toggle says (the grid has its own schedule).
 */
function SeoUtilsMapRankings({ projectId }: { projectId: string }) {
  const [data, setData] = useState<ProjectMapRankings | null>(null);
  const [locIndex, setLocIndex] = useState(0);

  useEffect(() => {
    let cancelled = false;
    getProjectMapRankings(projectId)
      .then((r) => !cancelled && setData(r))
      .catch(() => !cancelled && setData({ state: "none" }));
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  if (!data || data.state === "none") return null;
  const loc = data.locations[Math.min(locIndex, data.locations.length - 1)];

  return (
    <Card className="!gap-0 !py-0 overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/60 px-5 py-4">
        <div className="min-w-0">
          <h3 className="flex items-center gap-1.5 text-[15px] font-semibold tracking-tight">
            <MapPin className="h-4 w-4 text-primary" aria-hidden />
            Map rankings
          </h3>
          <p className="mt-0.5 text-[13px] text-muted-foreground">
            Google Maps rank across a {loc.gridSize}×{loc.gridSize} grid around the business · last run {shortDate(loc.ranAt.slice(0, 10))}
          </p>
        </div>
        {data.locations.length > 1 && (
          <label className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
            <span className="sr-only">Location</span>
            <select
              value={locIndex}
              onChange={(e) => setLocIndex(Number(e.target.value))}
              className="h-8 max-w-[18rem] truncate rounded-lg border border-border/60 bg-background px-2 text-[12.5px] text-foreground"
            >
              {data.locations.map((l, i) => (
                <option key={l.linkId} value={i}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead>
            <tr className="border-b border-border/60 text-left text-[11.5px] font-medium text-muted-foreground">
              <th className="px-5 py-2.5 font-medium">Keyword</th>
              <th className="px-3 py-2.5 text-right font-medium">Avg. rank</th>
              <th className="px-3 py-2.5 text-right font-medium">In top 3</th>
              <th className="px-3 py-2.5 text-right font-medium">vs last run</th>
              <th className="px-5 py-2.5 text-right font-medium">vs a month ago</th>
            </tr>
          </thead>
          <tbody>
            {loc.keywords.map((k) => (
              <tr key={k.keyword} className="border-b border-border/40 last:border-0">
                <td className="max-w-[18rem] truncate px-5 py-2" title={k.keyword}>{k.keyword}</td>
                <td className="px-3 py-2 text-right font-medium tabular-nums">{k.avgRank >= 21 ? "20+" : k.avgRank.toFixed(1)}</td>
                <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                  {k.top3} of {k.points}
                </td>
                <td className="px-3 py-2 text-right"><Change d={k.vsPrevious} /></td>
                <td className="px-5 py-2 text-right"><Change d={k.vsMonthAgo} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {loc.competitors && loc.competitors.length > 0 && (
        <div className="border-t border-border/60 px-5 py-4">
          <h4 className="text-[13px] font-semibold">Who beats you most</h4>
          <p className="mt-0.5 text-[12px] text-muted-foreground">Businesses in the top 3 ahead of this one, by grid points. Team only.</p>
          <ul className="mt-3 space-y-1.5">
            {loc.competitors.map((c, i) => (
              <li key={`${i}-${c.title}`} className="flex items-baseline gap-3 text-[13px]">
                <span className="min-w-0 flex-1 truncate font-medium" title={c.title}>{c.title}</span>
                {c.rating != null && (
                  <span className="inline-flex shrink-0 items-center gap-1 text-[12px] text-muted-foreground tabular-nums">
                    <Star className="h-3 w-3 fill-amber-400 text-amber-400" aria-hidden />
                    {c.rating.toFixed(1)}
                    {c.reviews != null && ` (${c.reviews})`}
                  </span>
                )}
                <span className="shrink-0 text-[12px] text-muted-foreground tabular-nums">ahead on {c.beatsInTop3} points</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

/** Rank change (▲ = moved up) with the top-3 points change under it. "-" when there's nothing to compare. */
function Change({ d }: { d: KeywordRow["vsPrevious"] }) {
  if (!d) return <span className="text-muted-foreground">-</span>;
  const c = formatGridChange(d);
  return (
    <span className="inline-flex flex-col items-end leading-tight tabular-nums">
      <span
        className={cn(
          "text-[12.5px] font-medium",
          c.tone === "good" && "text-emerald-600 dark:text-emerald-400",
          c.tone === "bad" && "text-rose-600 dark:text-rose-400",
          c.tone === "flat" && "text-muted-foreground"
        )}
      >
        {c.rank}
      </span>
      <span className="text-[11.5px] text-muted-foreground">{c.top3}</span>
    </span>
  );
}
