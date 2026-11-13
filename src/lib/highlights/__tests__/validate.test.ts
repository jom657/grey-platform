import { allowedNumbers, validateParagraphs } from "../validate";
import { parseParagraphs } from "../prompt";
import type { MonthFacts, Paragraphs } from "../types";

const facts: MonthFacts = {
  month: "2026-09",
  businessName: "Acme Plumbing",
  website: {
    organicSessions: { prior: 100, current: 138 },
    allSessions: { prior: 200, current: 210 },
    users: { prior: 150, current: 160 },
    newUsers: { prior: 120, current: 130 },
    returningUsers: { prior: 30, current: 30 },
    organicShare: 65.7,
  },
  search: null,
  keywords: null,
  gbp: null,
};

const para = (over: Partial<Paragraphs>): Paragraphs => ({
  website: null, search: null, keywords: null, gbp: null, ...over,
});

describe("allowedNumbers", () => {
  it("holds fact values and their changes", () => {
    const a = allowedNumbers(facts);
    expect(a.has("138")).toBe(true);
    expect(a.has("38%")).toBe(true); // organic sessions +38%
    expect(a.has("65.7%")).toBe(true);
    expect(a.has("2026")).toBe(true);
  });
});

describe("validateParagraphs", () => {
  it("accepts a clean paragraph", () => {
    expect(
      validateParagraphs(
        para({ website: "Organic visits grew 38% to 138, so more people found the site through Google." }),
        facts
      )
    ).toEqual([]);
  });

  it("accepts trailing zeros and thousands separators", () => {
    expect(validateParagraphs(para({ website: "Organic visits rose 38.0% to 138." }), facts)).toEqual([]);
  });

  it("rejects a number that isn't in the facts", () => {
    const e = validateParagraphs(para({ website: "Organic visits grew 40% this month." }), facts);
    expect(e.join(" ")).toContain("40");
  });

  it("checks numbers against their own block, and small numbers only as counts", () => {
    const withGbp: MonthFacts = {
      ...facts,
      gbp: {
        calls: { prior: 4, current: 47 }, directions: { prior: 0, current: 0 },
        websiteClicks: { prior: 0, current: 0 }, views: { prior: 0, current: 0 }, dataThrough: null,
      },
    };
    // 8 is only allowed as a plain count, never as a percent.
    expect(validateParagraphs(para({ gbp: "Calls rose 8% this month." }), withGbp).join(" ")).toContain("8%");
    expect(validateParagraphs(para({ gbp: "Calls rose to 47." }), withGbp)).toEqual([]);
    // 47 is a GBP number, not a website one.
    expect(validateParagraphs(para({ website: "Organic sessions reached 47." }), withGbp).join(" ")).toContain("47");
  });

  it("rejects dashes, banned words and UK spelling", () => {
    expect(validateParagraphs(para({ website: "Visits grew — nicely." }), facts).length).toBeGreaterThan(0);
    expect(validateParagraphs(para({ website: "We will leverage this growth." }), facts).length).toBeGreaterThan(0);
    expect(validateParagraphs(para({ website: "We will optimise the pages." }), facts).length).toBeGreaterThan(0);
  });

  it("rejects text for a block with no data and paragraphs over 60 words", () => {
    expect(validateParagraphs(para({ search: "Clicks went up." }), facts).join(" ")).toContain("search");
    const long = Array.from({ length: 61 }, () => "word").join(" ");
    expect(validateParagraphs(para({ website: long }), facts).length).toBeGreaterThan(0);
  });
});

describe("parseParagraphs", () => {
  it("reads the first JSON object and fills missing blocks with null", () => {
    expect(parseParagraphs('Here you go:\n{"website": "Fine.", "gbp": null}\nDone')).toEqual(
      para({ website: "Fine." })
    );
    expect(parseParagraphs("no json here")).toBeNull();
  });
});

describe("allowedNumbers: Google Maps grid", () => {
  const withMaps = {
    ...facts,
    maps: {
      locations: [
        {
          label: "Stapley Action Garage Door, 627 W Enid Ave",
          avgRank: { current: 4, prior: 5.8 },
          top3Share: { current: 37, prior: 23.5 },
          movers: [{ keyword: "garage door repair", current: 3, prior: 6 }],
        },
      ],
    },
  };

  it("allows map numbers, their changes and numbers in the location name in the gbp block", () => {
    const a = allowedNumbers(withMaps, "gbp");
    for (const n of ["4", "5.8", "1.8", "37%", "23.5%", "13.5%", "3", "6", "627"]) expect(a.has(n)).toBe(true);
  });

  it("does not allow map numbers in other blocks", () => {
    expect(allowedNumbers(withMaps, "search").has("5.8")).toBe(false);
  });

  it("rejects a made-up rank", () => {
    expect(allowedNumbers(withMaps, "gbp").has("2.7")).toBe(false);
  });
});

describe("validateParagraphs: Google Maps grid without Business Profile numbers", () => {
  it("accepts a gbp paragraph when only map facts exist", () => {
    const onlyMaps: MonthFacts = {
      ...facts,
      gbp: null,
      maps: { locations: [{ label: "Acme", avgRank: { current: 4, prior: 5.8 }, top3Share: { current: 37, prior: null }, movers: [] }] },
    };
    expect(validateParagraphs(para({ gbp: "Average map rank improved from 5.8 to 4, and the business is top 3 on 37% of the grid." }), onlyMaps)).toEqual([]);
  });
});

it("allowedNumbers never allows the internal 'not found' rank 21", () => {
  const f: MonthFacts = {
    ...facts,
    maps: { locations: [{ label: "Acme", avgRank: { current: 21, prior: 21 }, top3Share: { current: 0, prior: 0 }, movers: [{ keyword: "x", current: 3, prior: 21 }] }] },
  };
  expect(allowedNumbers(f, "gbp").has("21")).toBe(false);
  expect(allowedNumbers(f, "gbp").has("18")).toBe(false);
});
