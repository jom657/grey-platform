// Keyword rankings (the agency's Keyword rankings card and the client's Analytics view, via
// highlights.ts). Pure: built from stored weekly query positions.
import type { WeeklyQueryRow } from "@/lib/analytics-store/read";

/** One tracked search's position in the first and the last full week (impressions-weighted). */
export type RankMover = { query: string; before: number; now: number };

export type Rankings = {
  weeks: { top3: number; top10: number; top20: number; rest: number }[];
  /** Last full week: positions 1-3, 1-10 (includes the top 3) and 11-20. */
  top3: number;
  top10: number;
  secondPage: number;
  /** The same counts in the first full week, for the change. */
  before: { top3: number; top10: number; secondPage: number };
  /** Searches tracked (every week sums to this). */
  tracked: number;
  /** Mean position, last vs first week, over the searches seen in both weeks (lower is better). */
  avgPosition: { now: number; before: number } | null;
  /** Biggest moves between the first and the last week, among searches seen in both and on the
   *  first two pages in one of them; at most 5 each, biggest first. */
  movedUp: RankMover[];
  movedDown: RankMover[];
  gained: number;
  /** Set for a rolling window ("the last 5 weeks"); absent means the report's calendar month. */
  period?: string;
};

const MOVERS = 5;
/** Smaller moves are noise in a weekly average. */
const MIN_MOVE = 1;

function bucketOf(pos: number | undefined): "top3" | "top10" | "top20" | "rest" {
  if (pos === undefined) return "rest";
  return pos <= 3 ? "top3" : pos <= 10 ? "top10" : pos <= 20 ? "top20" : "rest";
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Weekly position buckets over full 7-day weeks of the month window (a trailing part-week is
 * dropped). Every week sums to the tracked query count: a tracked query with no impressions in a
 * week is "rest". top3 / top10 / secondPage are the last full week's counts (top10 includes top 3);
 * gained is the queries in the top 10 in the last full week that weren't in the top 10 in the first.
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
  const counts = (w: (typeof weeks)[number]) => ({ top3: w.top3, top10: w.top3 + w.top10, secondPage: w.top20 });
  let gained = 0;
  const both: RankMover[] = [];
  for (const q of tracked) {
    const now = last.get(q);
    const before = first.get(q);
    const b = bucketOf(now);
    if (b === "top3" || b === "top10") {
      const was = bucketOf(before);
      if (was !== "top3" && was !== "top10") gained++;
    }
    if (now !== undefined && before !== undefined) both.push({ query: q, before: round1(before), now: round1(now) });
  }
  const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const relevant = both.filter((m) => m.now <= 20 || m.before <= 20);
  const movedUp = relevant
    .filter((m) => m.before - m.now >= MIN_MOVE)
    .sort((a, b) => b.before - b.now - (a.before - a.now))
    .slice(0, MOVERS);
  const movedDown = relevant
    .filter((m) => m.now - m.before >= MIN_MOVE)
    .sort((a, b) => b.now - b.before - (a.now - a.before))
    .slice(0, MOVERS);
  return {
    weeks,
    ...counts(weeks[weekCount - 1]),
    before: counts(weeks[0]),
    tracked: tracked.length,
    avgPosition: both.length ? { now: round1(mean(both.map((m) => m.now))), before: round1(mean(both.map((m) => m.before))) } : null,
    movedUp,
    movedDown,
    gained,
  };
}
