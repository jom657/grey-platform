// buildRankings: counts now and 4 weeks before, average position and the biggest movers.
import { buildRankings } from "@/lib/reports/sections";

const row = (week: number, query: string, position: number) => ({ week, query, impressions: 10, posx: position * 10 });

it("counts, average position and movers between the first and the last week", () => {
  const tracked = ["a", "b", "c", "d", "e"];
  const rows = [
    row(0, "a", 14), row(3, "a", 4), // up 10, into the top 10
    row(0, "b", 6), row(3, "b", 13), // down 7, off the first page
    row(0, "c", 2), row(3, "c", 2.4), // under a full position: not a mover
    row(0, "d", 40), row(3, "d", 35), // never on the first two pages: not a mover
    row(3, "e", 1), // new this week: not in the average or the movers
  ];
  const r = buildRankings(tracked, rows, 4)!;
  expect(r.tracked).toBe(5);
  expect(r).toMatchObject({ top3: 2, top10: 3, secondPage: 1 });
  expect(r.before).toEqual({ top3: 1, top10: 2, secondPage: 1 });
  expect(r.movedUp).toEqual([{ query: "a", before: 14, now: 4 }]);
  expect(r.movedDown).toEqual([{ query: "b", before: 6, now: 13 }]);
  expect(r.avgPosition).toEqual({ before: 15.5, now: 13.6 });
  expect(r.gained).toBe(2); // a and e
});

it("null without tracked searches or data", () => {
  expect(buildRankings([], [], 4)).toBeNull();
  expect(buildRankings(["a"], [], 4)).toBeNull();
});

import { summariseReviews } from "@/lib/project-analytics/activity";

it("reviews: rating over all, the period's new ones, and those with no reply", () => {
  const r = (stars: number, day: string, reply: string | null) => ({ reviewer: `R${day}`, starRating: stars, comment: null, reviewCreateTime: new Date(`2026-12-${day}T00:00:00Z`), ownerReplyComment: reply });
  const s = summariseReviews([r(5, "07", null), r(3, "05", "Thanks"), r(4, "01", null)], { start: new Date("2026-12-04T00:00:00Z"), end: new Date("2026-12-08T00:00:00Z") })!;
  expect(s).toMatchObject({ total: 3, average: 4, inPeriod: 2, periodAverage: 4, awaiting: 2 });
  expect(s.awaitingRecent.map((x) => x.reviewer)).toEqual(["R07", "R01"]);
  expect(summariseReviews([], { start: new Date(), end: new Date() })).toBeNull();
});
