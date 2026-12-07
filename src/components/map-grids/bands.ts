// Client-safe display helpers for the Map rank grid heatmap (also used by the client report).

import type { GridChange } from "@/lib/seo-utils/format";

export type RankBand = "top3" | "top10" | "top20" | "none";

/** 1–3, 4–10, 11–20, or not in the top 20 (null). */
export function rankBand(rank: number | null): RankBand {
  if (rank == null) return "none";
  if (rank <= 3) return "top3";
  if (rank <= 10) return "top10";
  if (rank <= 20) return "top20";
  return "none";
}

/** The number shown in a cell. */
export function rankLabel(rank: number | null): string {
  return rank == null || rank > 20 ? "20+" : String(rank);
}

/**
 * Cell colours per band. Solid fills (no opacity) so the number keeps the same contrast on any page
 * background, light or dark: white on the 700 shades is at least 5:1, amber-950 on amber-400 about 10:1.
 */
export const BAND_CELL: Record<RankBand, string> = {
  top3: "bg-emerald-700 text-white",
  top10: "bg-amber-400 text-amber-950",
  top20: "bg-orange-700 text-white",
  none: "bg-rose-700 text-white",
};

export const BAND_LEGEND: { band: RankBand; label: string }[] = [
  { band: "top3", label: "1–3" },
  { band: "top10", label: "4–10" },
  { band: "top20", label: "11–20" },
  { band: "none", label: "20+" },
];

/** Change vs Before in formatGridChange's shape: avgRank older − latest (positive = better), top3 latest − older. */
export function snapshotChange(
  latest: { avgRank: number; top3: number },
  before: { avgRank: number; top3: number } | null,
): GridChange | null {
  if (!before) return null;
  return { avgRank: Math.round((before.avgRank - latest.avgRank) * 10) / 10, top3: latest.top3 - before.top3 };
}

/** Average rank for display; 21 is "not in the top 20" everywhere. */
export function avgRankLabel(avg: number): string {
  return avg >= 21 ? "20+" : avg.toFixed(1);
}
