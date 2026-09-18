import type { GbpReviewRecord } from "@prisma/client";

export type GbpReport = {
  windowDays: number;
  avgRating: number;
  avgRatingPrior: number;
  volume: number;
  volumePrior: number;
  responseRate: number; // 0..100, POSTED / total in current window
  responseRatePrior: number;
  medianTurnaroundHours: number | null; // reviewCreateTime → postedAt, current window
  starDistribution: Record<1 | 2 | 3 | 4 | 5, number>;
  volumeSeries: { label: string; count: number }[];
};

const DAY = 24 * 60 * 60 * 1000;

function avg(nums: number[]): number {
  if (!nums.length) return 0;
  return nums.reduce((s, n) => s + n, 0) / nums.length;
}
function median(nums: number[]): number | null {
  if (!nums.length) return null;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
function inRange(d: Date | null, start: number, end: number): boolean {
  if (!d) return false;
  const t = d.getTime();
  return t >= start && t < end;
}
function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/**
 * Reputation report over a rolling window, computed purely from persisted
 * review records. Deltas compare the current window to the equal-length prior
 * window. `now` is injectable for tests.
 */
export function buildGbpReport(records: GbpReviewRecord[], windowDays: number, now: Date = new Date()): GbpReport {
  const nowT = now.getTime();
  const curStart = nowT - windowDays * DAY;
  const priorStart = nowT - 2 * windowDays * DAY;

  const cur = records.filter((r) => inRange(r.reviewCreateTime, curStart, nowT));
  const prior = records.filter((r) => inRange(r.reviewCreateTime, priorStart, curStart));

  const dist: Record<1 | 2 | 3 | 4 | 5, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const r of cur) {
    if (r.starRating >= 1 && r.starRating <= 5) dist[r.starRating as 1 | 2 | 3 | 4 | 5]++;
  }

  const turnarounds = cur
    .filter((r) => r.replyState === "POSTED" && r.reviewCreateTime && r.postedAt)
    .map((r) => (r.postedAt!.getTime() - r.reviewCreateTime!.getTime()) / (60 * 60 * 1000))
    .filter((h) => h >= 0);

  // Volume-over-time: ~8 even buckets across the current window.
  const buckets = Math.min(8, Math.max(1, Math.ceil(windowDays / Math.max(1, Math.round(windowDays / 8)))));
  const span = (nowT - curStart) / buckets;
  const volumeSeries = Array.from({ length: buckets }, (_, i) => {
    const bStart = curStart + i * span;
    const bEnd = i === buckets - 1 ? nowT : bStart + span;
    const count = cur.filter((r) => inRange(r.reviewCreateTime, bStart, bEnd)).length;
    return { label: new Date(bStart).toLocaleDateString("en-US", { month: "short", day: "numeric" }), count };
  });

  const rate = (rows: GbpReviewRecord[]) =>
    rows.length ? Math.round((rows.filter((r) => r.replyState === "POSTED").length / rows.length) * 100) : 0;

  return {
    windowDays,
    avgRating: round1(avg(cur.map((r) => r.starRating))),
    avgRatingPrior: round1(avg(prior.map((r) => r.starRating))),
    volume: cur.length,
    volumePrior: prior.length,
    responseRate: rate(cur),
    responseRatePrior: rate(prior),
    medianTurnaroundHours: median(turnarounds) === null ? null : round1(median(turnarounds)!),
    starDistribution: dist,
    volumeSeries,
  };
}
