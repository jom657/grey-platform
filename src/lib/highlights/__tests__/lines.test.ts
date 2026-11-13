import { factsToLines, pctChange } from "../lines";
import type { MonthFacts } from "../types";

const p = (prior: number, current: number) => ({ prior, current });

function facts(over: Partial<MonthFacts> = {}): MonthFacts {
  return {
    month: "2026-09",
    businessName: "Jet'n Drains",
    website: {
      organicSessions: p(148, 163),
      allSessions: p(200, 176),
      users: p(128, 128),
      newUsers: p(0, 0),
      returningUsers: p(0, 11),
      organicShare: 92.6,
    },
    search: {
      clicks: p(21, 28),
      impressions: p(10600, 9440),
      ctr: { prior: 0.2, current: 0.3 },
      position: { prior: 42.7, current: 38.6 },
    },
    keywords: {
      improved: 3, declined: 1, started: 8, stopped: 2,
      positionsGained: 28, positionsLost: 4, localPackToday: { inPack: 2, tracked: 15 },
    },
    gbp: {
      calls: p(1, 4), directions: p(51, 48), websiteClicks: p(19, 14), views: p(0, 0), dataThrough: "2026-09-27",
    },
    ...over,
  };
}

describe("pctChange", () => {
  it("is one decimal, null when prior is 0", () => {
    expect(pctChange(163, 148)).toBe(10.1);
    expect(pctChange(5, 0)).toBeNull();
    expect(pctChange(0, 5)).toBe(-100);
  });
});

describe("factsToLines", () => {
  const l = factsToLines(facts());

  it("writes increases, decreases, steady values and first values", () => {
    expect(l.website[0]).toBe("Organic search sessions increased by 10.1%, from 148 to 163.");
    expect(l.website[1]).toBe("Website sessions decreased by 12%, from 200 to 176.");
    expect(l.website[2]).toBe("Website users held steady at 128.");
    expect(l.website).toContain("Returning users: 11 this month, none the month before.");
    expect(l.website.join(" ")).not.toContain("New users");
    expect(l.website).toContain("Organic search brought 92.6% of all sessions.");
  });

  it("writes search lines with thousands separators, click rate and position", () => {
    expect(l.search).toEqual([
      "Clicks from Google increased by 33.3%, from 21 to 28.",
      "Times shown in Google decreased by 10.9%, from 10,600 to 9,440.",
      "Click rate improved from 0.2% to 0.3%.",
      "Average position improved from 42.7 to 38.6, a gain of 4.1 places.",
    ]);
    const worse = factsToLines(facts({ search: { ...facts().search!, position: { prior: 20.1, current: 20.2 } } }));
    expect(worse.search[3]).toBe("Average position slipped from 20.1 to 20.2.");
  });

  it("writes keyword movement and today's Local Pack", () => {
    expect(l.keywords).toEqual([
      "3 keywords moved up and 1 moved down, a net gain of 24 positions. 8 new keywords started showing and 2 stopped.",
      "Today the business shows in the Local Pack for 2 of 15 tracked keywords.",
    ]);
    const onlyDown = factsToLines(facts({
      keywords: { improved: 0, declined: 1, started: 0, stopped: 2, positionsGained: 0, positionsLost: 6, localPackToday: null },
    }));
    expect(onlyDown.keywords).toEqual(["1 keyword moved down, a net loss of 6 positions. 2 keywords stopped showing."]);
  });

  it("writes GBP lines and the partial-month note", () => {
    expect(l.gbp).toEqual([
      "Calls increased by 300%, from 1 to 4.",
      "Direction requests decreased by 5.9%, from 51 to 48.",
      "Website clicks decreased by 26.3%, from 19 to 14.",
      "Business Profile data runs through Sep 27.",
    ]);
  });

  it("skips the comparison when the month before isn't fully covered", () => {
    const g = factsToLines(facts({
      gbp: {
        calls: { current: 47, prior: null }, directions: { current: 0, prior: null },
        websiteClicks: { current: 57, prior: null }, views: { current: 1634, prior: null }, dataThrough: null,
      },
    })).gbp;
    expect(g).toEqual(["Calls: 47 this month.", "Website clicks: 57 this month.", "Profile views: 1,634 this month."]);
  });

  it("returns no lines for missing blocks", () => {
    const none = factsToLines(facts({ website: null, search: null, keywords: null, gbp: null }));
    expect(none).toEqual({ website: [], search: [], keywords: [], gbp: [] });
  });
});

describe("factsToLines: Google Maps grid", () => {
  const maps: NonNullable<MonthFacts["maps"]> = {
    locations: [
      {
        label: "Believe Plumbing, Hayden",
        avgRank: { current: 4, prior: 5.8 },
        top3Share: { current: 37, prior: 23.5 },
        movers: [
          { keyword: "plumber", current: 3, prior: 6 },
          { keyword: "drain cleaning", current: 7, prior: 5.5 },
        ],
      },
    ],
  };

  it("adds map lines to the Business Profile block", () => {
    expect(factsToLines(facts({ maps })).gbp.slice(-3)).toEqual([
      "Google Maps grid (Believe Plumbing, Hayden): average rank 4, from 5.8 the month before.",
      "Top 3 on 37% of the grid, from 23.5%.",
      "Biggest moves: plumber 6 to 3; drain cleaning 5.5 to 7.",
    ]);
  });

  it("writes first values when there was no run the month before", () => {
    const first = { locations: [{ ...maps.locations[0], avgRank: { current: 4, prior: null }, top3Share: { current: 37, prior: null }, movers: [] }] };
    expect(factsToLines(facts({ maps: first })).gbp.slice(-2)).toEqual([
      "Google Maps grid (Believe Plumbing, Hayden): average rank 4.",
      "Top 3 on 37% of the grid.",
    ]);
  });

  it("shows map lines even without Business Profile numbers", () => {
    expect(factsToLines(facts({ maps, gbp: null })).gbp).toHaveLength(3);
  });

  it("drops the Local Pack line when there are map facts", () => {
    const k = facts({ maps, keywords: { ...facts().keywords!, localPackToday: null } }).keywords;
    expect(factsToLines(facts({ maps, keywords: k })).keywords.join(" ")).not.toMatch(/Local Pack/);
  });
});

describe("factsToLines: Google Maps grid, not found in the top 20", () => {
  it("never writes the internal rank 21", () => {
    const lines = factsToLines(
      facts({
        maps: {
          locations: [
            {
              label: "Acme",
              avgRank: { current: 21, prior: 21 },
              top3Share: { current: 0, prior: 0 },
              movers: [{ keyword: "plumber", current: 3, prior: 21 }],
            },
          ],
        },
      })
    ).gbp.join(" ");
    expect(lines).not.toMatch(/\b21\b/);
    expect(lines).toContain("Google Maps grid (Acme): not in the top 20, same as the month before.");
    expect(lines).toContain("plumber from outside the top 20 to 3");
  });
});
