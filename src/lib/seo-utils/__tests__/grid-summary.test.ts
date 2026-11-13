import { compareRuns, pickMonthAgo, type RunWithKeywords } from "@/lib/seo-utils/grid-summary";

const DAY = 86_400_000;
const NOW = new Date("2026-11-09T08:00:00Z");
const ago = (d: number) => new Date(NOW.getTime() - d * DAY);
const run = (daysAgo: number, keywords: [string, number, number][]): RunWithKeywords => ({
  ranAt: ago(daysAgo),
  pointCount: 81,
  keywords: keywords.map(([keyword, avgRank, top3]) => ({ keyword, avgRank, top3 })),
});

describe("pickMonthAgo", () => {
  it("picks the run closest to 30 days before the latest", () => {
    const runs = [0, 7, 14, 28, 35].map((d) => ({ ranAt: ago(d) }));
    expect(pickMonthAgo(runs, NOW)).toBe(3);
  });

  it("returns null when no run is at least 20 days older", () => {
    expect(pickMonthAgo([0, 7, 14].map((d) => ({ ranAt: ago(d) })), NOW)).toBeNull();
  });
});

describe("compareRuns", () => {
  const latest = run(0, [["plumber", 3.2, 40], ["new keyword", 10, 5]]);
  const previous = run(7, [["plumber", 4.0, 35], ["dropped keyword", 2, 70]]);
  const monthAgo = run(28, [["plumber", 6.5, 20]]);

  it("lists only the latest run's keywords", () => {
    expect(compareRuns(latest, previous, monthAgo).map((r) => r.keyword)).toEqual(["plumber", "new keyword"]);
  });

  it("change in rank is positive when the rank got better (smaller)", () => {
    const row = compareRuns(latest, previous, monthAgo)[0];
    expect(row).toMatchObject({ avgRank: 3.2, top3: 40, points: 81 });
    expect(row.vsPrevious).toEqual({ avgRank: 0.8, top3: 5 });
    expect(row.vsMonthAgo).toEqual({ avgRank: 3.3, top3: 20 });
  });

  it("a keyword missing from an older run has no change for it", () => {
    const row = compareRuns(latest, previous, monthAgo)[1];
    expect(row.vsPrevious).toBeNull();
    expect(row.vsMonthAgo).toBeNull();
  });

  it("no older runs at all gives no changes", () => {
    expect(compareRuns(latest, null, null)[0]).toMatchObject({ vsPrevious: null, vsMonthAgo: null });
  });
});
