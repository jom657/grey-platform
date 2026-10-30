import {
  nextPostKind,
  areaName,
  mentionsArea,
  factsForArea,
  factCount,
  pickLocalArea,
  pickLocalService,
  validateLocalFacts,
  localFactsNote,
  normKeyword,
  defaultLocalAreas,
  type AreaFacts,
} from "@/lib/blog/local";

const empty: AreaFacts = { reviews: [], photos: [], gscQueries: [] };

describe("nextPostKind", () => {
  it("starts with AUTHORITY and then alternates", () => {
    expect(nextPostKind(null)).toBe("AUTHORITY");
    expect(nextPostKind({ kind: "AUTHORITY" })).toBe("LOCAL");
    expect(nextPostKind({ kind: "LOCAL" })).toBe("AUTHORITY");
  });
});

describe("area matching", () => {
  it("uses the city part of 'City, ST'", () => {
    expect(areaName("Tampa, FL")).toBe("Tampa");
    expect(areaName("  Hyde Park ")).toBe("Hyde Park");
  });
  it("matches whole words, case-insensitive", () => {
    expect(mentionsArea("Great job on our Hyde Park bungalow", "Hyde Park")).toBe(true);
    expect(mentionsArea("great job in TAMPA today", "Tampa, FL")).toBe(true);
  });
  it("never matches inside another word", () => {
    expect(mentionsArea("Fixed our dryer vent", "Rye")).toBe(false);
    expect(mentionsArea("Bathroom remodel", "Bath")).toBe(false);
  });
  it("matches slug forms in file and folder names", () => {
    expect(mentionsArea("believe_drain-cleaning_sandpoint-id_03.jpg", "Sandpoint, ID")).toBe(true);
    expect(mentionsArea("jobs/Hyde-Park/IMG_1.jpg", "Hyde Park")).toBe(true);
    expect(mentionsArea("jobs/hyde_park/IMG_1.jpg", "Hyde Park")).toBe(true);
  });
  it("ignores an empty area", () => {
    expect(mentionsArea("anything", "  ")).toBe(false);
  });
});

describe("factsForArea", () => {
  it("keeps only reviews, photos (folder + name) and queries that mention the area", () => {
    const src: AreaFacts = {
      reviews: [
        { id: "r1", name: "Ann B.", text: "They fixed our drain in Hyde Park fast" },
        { id: "r2", name: "Bo C.", text: "Great service downtown" },
      ],
      photos: [
        { driveFileId: "p1", name: "IMG_1.jpg", folder: "Jobs/Hyde Park" },
        { driveFileId: "p2", name: "IMG_2.jpg", folder: "Jobs/Ybor" },
      ],
      gscQueries: [
        { query: "plumber hyde park tampa", impressions: 40, position: 9 },
        { query: "plumber tampa", impressions: 400, position: 5 },
      ],
    };
    const f = factsForArea("Hyde Park", src);
    expect(f.reviews.map((r) => r.id)).toEqual(["r1"]);
    expect(f.photos.map((p) => p.driveFileId)).toEqual(["p1"]);
    expect(f.gscQueries.map((q) => q.query)).toEqual(["plumber hyde park tampa"]);
    expect(factCount(f)).toBe(3);
  });
});

describe("pickLocalArea", () => {
  const one: AreaFacts = { ...empty, reviews: [{ id: "r", name: "A", text: "x" }] };
  const two: AreaFacts = { ...one, gscQueries: [{ query: "q", impressions: 1, position: 1 }] };
  it("picks a never-used area before a used one", () => {
    const facts = new Map([["Hyde Park", one], ["Ybor", one]]);
    expect(pickLocalArea(["Hyde Park", "Ybor"], facts, new Map([["hyde park", new Date("2026-10-01")]]))).toBe("Ybor");
  });
  it("picks the area used longest ago when all were used", () => {
    const facts = new Map([["Hyde Park", one], ["Ybor", one]]);
    const used = new Map([["hyde park", new Date("2026-10-20")], ["ybor", new Date("2026-09-01")]]);
    expect(pickLocalArea(["Hyde Park", "Ybor"], facts, used)).toBe("Ybor");
  });
  it("breaks ties by more facts, then list order", () => {
    expect(pickLocalArea(["Hyde Park", "Ybor"], new Map([["Hyde Park", one], ["Ybor", two]]), new Map())).toBe("Ybor");
    expect(pickLocalArea(["Hyde Park", "Ybor"], new Map([["Hyde Park", one], ["Ybor", one]]), new Map())).toBe("Hyde Park");
  });
  it("never picks an area with no facts, and returns null when none has any", () => {
    expect(pickLocalArea(["Hyde Park", "Ybor"], new Map([["Hyde Park", empty], ["Ybor", one]]), new Map())).toBe("Ybor");
    expect(pickLocalArea(["Hyde Park"], new Map([["Hyde Park", empty]]), new Map())).toBeNull();
  });
});

describe("pickLocalService", () => {
  const facts: AreaFacts = { ...empty, reviews: [{ id: "r", name: "A", text: "Water heater install in Hyde Park" }] };
  it("prefers an unused service, ties broken by mentions in the facts", () => {
    expect(pickLocalService(["Drain cleaning", "Water heater"], "Hyde Park", facts, new Map())).toEqual({
      service: "Water heater",
      reused: false,
    });
  });
  it("skips services already used in that area", () => {
    const used = new Map([["water heater|hyde park", new Date("2026-10-01")]]);
    expect(pickLocalService(["Drain cleaning", "Water heater"], "Hyde Park", facts, used)).toEqual({
      service: "Drain cleaning",
      reused: false,
    });
  });
  it("reuses the pair used longest ago once every service was used", () => {
    const used = new Map([
      ["water heater|hyde park", new Date("2026-10-01")],
      ["drain cleaning|hyde park", new Date("2026-08-01")],
    ]);
    expect(pickLocalService(["Drain cleaning", "Water heater"], "Hyde Park, FL", facts, used)).toEqual({
      service: "Drain cleaning",
      reused: true,
    });
  });
});

describe("validateLocalFacts", () => {
  const ctxFacts: AreaFacts = {
    reviews: [{ id: "r1", name: "A", text: "Hyde Park" }],
    photos: [{ driveFileId: "p1", name: "a.jpg", folder: "Hyde Park" }],
    gscQueries: [{ query: "plumber hyde park", impressions: 10, position: 8 }],
  };
  const review = { type: "review", ref: "r1", text: "A reviewer in Hyde Park praised the fast drain repair" };
  const research = { type: "research", text: "Most Hyde Park homes were built before 1940", sourceUrl: "https://example.org/hp" };

  it("accepts two facts with one data fact from the context", () => {
    const r = validateLocalFacts([review, research], { facts: ctxFacts, requireDataFact: true });
    expect(r.problems).toEqual([]);
    expect(r.facts).toHaveLength(2);
  });
  it("needs at least 2 facts", () => {
    expect(validateLocalFacts([review], { facts: ctxFacts, requireDataFact: true }).problems.join(" ")).toContain(
      "at least 2 local facts"
    );
    expect(validateLocalFacts(undefined, { facts: ctxFacts, requireDataFact: true }).problems.join(" ")).toContain(
      "at least 2 local facts"
    );
  });
  it("names a ref that isn't in the context", () => {
    const bad = { type: "photo", ref: "nope", text: "A photo of a Hyde Park job site" };
    expect(validateLocalFacts([bad, research], { facts: ctxFacts, requireDataFact: true }).problems.join(" ")).toContain("nope");
  });
  it("needs a data fact unless waived", () => {
    const research2 = { ...research, text: "Hyde Park sits on sandy soil near the bay" };
    expect(validateLocalFacts([research, research2], { facts: ctxFacts, requireDataFact: true }).problems.join(" ")).toContain(
      "review, photo or gsc"
    );
    expect(validateLocalFacts([research, research2], { facts: ctxFacts, requireDataFact: false }).problems).toEqual([]);
  });
  it("needs an https source for research facts", () => {
    const r = validateLocalFacts([review, { ...research, sourceUrl: "http://x.org" }], { facts: ctxFacts, requireDataFact: true });
    expect(r.problems.join(" ")).toContain("https");
  });
  it("needs 10-300 characters of text", () => {
    const r = validateLocalFacts([review, { ...research, text: "short" }], { facts: ctxFacts, requireDataFact: true });
    expect(r.problems.join(" ")).toContain("10-300");
  });
});

describe("helpers", () => {
  it("normKeyword lowercases and collapses spaces", () => {
    expect(normKeyword("  Drain  Cleaning Hyde Park ")).toBe("drain cleaning hyde park");
  });
  it("localFactsNote lists the area, service and each fact", () => {
    const note = localFactsNote("Hyde Park", "Drain cleaning", [
      { type: "research", text: "Old clay pipes", sourceUrl: "https://example.org" },
    ]);
    expect(note).toContain("Hyde Park");
    expect(note).toContain("Drain cleaning");
    expect(note).toContain("Old clay pipes");
    expect(note).toContain("https://example.org");
  });
});

describe("defaultLocalAreas (no Blog settings list)", () => {
  it("splits comma lists into one area per city, with the state", () => {
    expect(defaultLocalAreas("Plano, Frisco, McKinney TX", null)).toEqual(["Plano, TX", "Frisco, TX", "McKinney, TX"]);
  });
  it("uses the client's address state for cities without one", () => {
    expect(defaultLocalAreas("Tampa and Brandon", "1 Main St, Tampa, FL 33602")).toEqual(["Tampa, FL", "Brandon, FL"]);
  });
  it("keeps plain lines when nothing parses to a city + state", () => {
    expect(defaultLocalAreas("Hyde Park\nSeminole Heights", null)).toEqual(["Hyde Park", "Seminole Heights"]);
    expect(defaultLocalAreas(null, null)).toEqual([]);
  });
});
