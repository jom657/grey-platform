import { buildGbpReport } from "@/lib/gbp/report";
import type { GbpReviewRecord } from "@prisma/client";

const NOW = new Date("2026-09-30T00:00:00Z");
const mk = (o: Partial<GbpReviewRecord>): GbpReviewRecord =>
  ({
    starRating: 5,
    replyState: "NONE",
    reviewCreateTime: new Date("2026-09-20T00:00:00Z"),
    postedAt: null,
    ...o,
  } as GbpReviewRecord);

describe("buildGbpReport", () => {
  it("splits current vs prior window and averages current only", () => {
    const recs = [
      mk({ starRating: 4, reviewCreateTime: new Date("2026-09-20T00:00:00Z") }),
      mk({ starRating: 2, reviewCreateTime: new Date("2026-08-20T00:00:00Z") }),
    ];
    const r = buildGbpReport(recs, 30, NOW);
    expect(r.volume).toBe(1);
    expect(r.avgRating).toBe(4);
    expect(r.volumePrior).toBe(1);
    expect(r.avgRatingPrior).toBe(2);
  });

  it("computes response rate over the current window", () => {
    const recs = [mk({ replyState: "POSTED" }), mk({ replyState: "NONE" })];
    expect(buildGbpReport(recs, 30, NOW).responseRate).toBe(50);
  });

  it("median turnaround in hours (POSTED only)", () => {
    const recs = [
      mk({ replyState: "POSTED", reviewCreateTime: new Date("2026-09-20T00:00:00Z"), postedAt: new Date("2026-09-20T04:00:00Z") }),
      mk({ replyState: "POSTED", reviewCreateTime: new Date("2026-09-21T00:00:00Z"), postedAt: new Date("2026-09-21T08:00:00Z") }),
    ];
    expect(buildGbpReport(recs, 30, NOW).medianTurnaroundHours).toBe(6);
  });

  it("counts the star distribution in the current window", () => {
    const recs = [mk({ starRating: 5 }), mk({ starRating: 5 }), mk({ starRating: 3 })];
    const d = buildGbpReport(recs, 30, NOW).starDistribution;
    expect(d[5]).toBe(2);
    expect(d[3]).toBe(1);
    expect(d[1]).toBe(0);
  });

  it("empty → zeros and null turnaround", () => {
    const r = buildGbpReport([], 30, NOW);
    expect(r.volume).toBe(0);
    expect(r.avgRating).toBe(0);
    expect(r.responseRate).toBe(0);
    expect(r.medianTurnaroundHours).toBeNull();
  });
});
