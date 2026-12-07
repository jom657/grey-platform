// Keyword rankings buckets (the agency's Keyword rankings card and the client's Analytics view, via
// highlights.ts). Pure: built from stored weekly query positions.
import type { WeeklyQueryRow } from "@/lib/analytics-store/read";

export type Rankings = {
  weeks: { top3: number; top10: number; top20: number; rest: number }[];
  top3: number;
  top10: number;
  gained: number;
  /** Set for a rolling window ("the last 5 weeks"); absent means the report's calendar month. */
  period?: string;
};

function bucketOf(pos: number | undefined): "top3" | "top10" | "top20" | "rest" {
  if (pos === undefined) return "rest";
  return pos <= 3 ? "top3" : pos <= 10 ? "top10" : pos <= 20 ? "top20" : "rest";
}

/**
 * Weekly position buckets over full 7-day weeks of the month window (a trailing part-week is
 * dropped). Every week sums to the tracked query count: a tracked query with no impressions in a
 * week is "rest". top3 / top10 are the last full week's counts (top10 includes top 3); gained is
 * the queries in the top 10 in the last full week that weren't in the top 10 in the first.
 */
export function buildRankings(tracked: string[], rows: WeeklyQueryRow[], weekCount: number): Rankings | null {
  if (tracked.length === 0 || weekCount < 1) return null;
  const pos = Array.from({ length: weekCount }, () => new Map<string, number>());
  for (const r of rows) {
    if (r.week < 0 || r.week >= weekCount || r.impressions <= 0) continue;
    pos[r.week].set(r.query, r.posx / r.impressions);
  }
  if (pos.every((m) => m.size === 0)) return null;
  const weeks = pos.map((m) => {
    const b = { top3: 0, top10: 0, top20: 0, rest: 0 };
    for (const q of tracked) b[bucketOf(m.get(q))]++;
    return b;
  });
  const first = pos[0];
  const last = pos[weekCount - 1];
  let top3 = 0;
  let top10 = 0;
  let gained = 0;
  for (const q of tracked) {
    const now = bucketOf(last.get(q));
    if (now === "top3") top3++;
    if (now === "top3" || now === "top10") {
      top10++;
      const before = bucketOf(first.get(q));
      if (before !== "top3" && before !== "top10") gained++;
    }
  }
  return { weeks, top3, top10, gained };
}
