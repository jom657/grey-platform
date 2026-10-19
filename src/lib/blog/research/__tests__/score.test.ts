import { scoreSerp, tierOf, angleOf, signalsLabel, summarizeResearch, formatResearchTable, type ResearchRow } from "@/lib/blog/research/score";

const r = (domain: string, title: string, i = 1) => ({ position: i, domain, title, url: `https://${domain}/x` });

// Best possible top 10: 30 points a result (forum 20 + weak title 10), top 3 doubled → 390.
const pct = (earned: number) => Math.round((earned / 390) * 100);

it("scores forum/social/directory once per result, weak titles and small sites, top 3 doubled", () => {
  const out = scoreSerp("tankless water heater repair sandpoint", [
    r("reddit.com", "Tankless water heater repair in Sandpoint?"), // #1 forum 20, title ok → ×2
    r("diy.stackexchange.com", "Water heater not heating"), // #2 forum 20 + weak 10 → ×2
    r("yelp.com", "Top 10 Tankless Water Heater Repair near Sandpoint"), // #3 social 15 (yelp once) → ×2
    r("angi.com", "Water heater pros"), // directory 10 + weak 10
    r("smallplumber.com", "Tankless Water Heater Repair Sandpoint ID"), // small site 5
    r("homedepot.com", "Tankless water heaters"), // authority: weak 10 only
  ]);
  expect(out.signals).toEqual({ forum: 2, social: 1, directory: 1, weakTitle: 3, nonAuth: 1 });
  expect(out.score).toBe(pct(20 * 2 + 30 * 2 + 15 * 2 + 20 + 5 + 10));
  expect(out.score).toBe(42);
});

it("scores a strong local results page low (no more 100 for everything)", () => {
  const serp = Array.from({ length: 10 }, (_, i) =>
    r(`plumber${i}.com`, "Tankless Water Heater Repair in Sandpoint, ID", i + 1)
  );
  const out = scoreSerp("tankless water heater repair sandpoint", serp);
  expect(out.score).toBe(pct(5 * 13));
  expect(out.score).toBeLessThan(30);
});

it("reaches 100 only when every result is a forum with a weak title", () => {
  const serp = Array.from({ length: 10 }, (_, i) => r("reddit.com", "unrelated", i + 1));
  expect(scoreSerp("roof leak mesa", serp).score).toBe(100);
});

it("counts a title as weak only when it misses more than a third of the keyword", () => {
  // "repair" missing: 1 of 5 words → not weak
  expect(scoreSerp("tankless water heater repair sandpoint", [r("x.org", "Tankless Water Heaters in Sandpoint")]).signals.weakTitle).toBe(0);
  // 2 of 5 missing → weak
  expect(scoreSerp("tankless water heater repair sandpoint", [r("x.org", "Tankless water heaters")]).signals.weakTitle).toBe(1);
});

it("treats plurals as the same word for the title check", () => {
  expect(scoreSerp("roof leaks mesa", [r("x.org", "Roof Leak Repair in Mesa")]).signals.weakTitle).toBe(0);
});

it("assigns tiers", () => {
  expect(tierOf(60)).toBe("TIER_1");
  expect(tierOf(59)).toBe("TIER_2");
  expect(tierOf(30)).toBe("TIER_2");
  expect(tierOf(29)).toBe("SKIP");
});

it("assigns angles", () => {
  expect(angleOf("how much does a panel upgrade cost in phoenix")).toBe("cost guide");
  expect(angleOf("tankless vs tank water heater sandpoint")).toBe("comparison");
  expect(angleOf("best roofer in mesa")).toBe("comparison");
  expect(angleOf("how to fix a running toilet")).toBe("how-to");
  expect(angleOf("ac breaker keeps tripping")).toBe("problem-solution");
  expect(angleOf("garage door repair gilbert")).toBe("local service");
});

const row = (keyword: string, score: number, extra: Partial<ResearchRow> = {}): ResearchRow => ({
  keyword,
  workingTitle: keyword,
  score,
  signals: { forum: 0, social: 0, directory: 0, weakTitle: 0, nonAuth: 0 },
  tier: tierOf(score),
  angle: tierOf(score) === "SKIP" ? null : angleOf(keyword),
  currentRank: null,
  paa: [],
  aiOverview: null,
  serpTop: [],
  ...extra,
});

it("summarizes: tier counts, top 3 Tier 1 by score, patterns", () => {
  const rows = [
    row("a cost mesa", 90, { signals: { forum: 2, social: 0, directory: 0, weakTitle: 0, nonAuth: 0 }, aiOverview: { detected: true, citations: [] } }),
    row("b mesa", 70),
    row("c mesa", 65),
    row("d mesa", 61),
    row("e mesa", 40),
    row("f mesa", 10),
  ];
  const s = summarizeResearch(rows);
  expect(s).toMatchObject({ tier1: 4, tier2: 1, skip: 1, top3: ["a cost mesa", "b mesa", "c mesa"] });
  expect(s.patterns).toContain("Forums in the top 10 for 1 of 6 keywords");
  expect(s.patterns).toContain("AI Overview on 1 of 6 keywords");
});

it("labels signals and formats the table like the skill", () => {
  expect(signalsLabel({ forum: 2, social: 1, directory: 1, weakTitle: 0, nonAuth: 0 })).toBe("forum:2 social:1 dir:1");
  expect(signalsLabel({ forum: 0, social: 0, directory: 0, weakTitle: 0, nonAuth: 0 })).toBe("none");
  const t = formatResearchTable([row("roof leak mesa", 72)]);
  expect(t.split("\n")[0]).toMatch(/^KEYWORD\s+SCORE\s+SIGNALS\s+ANGLE\s+TIER$/);
  expect(t).toMatch(/roof leak mesa\s+72\s+none\s+problem-solution\s+Tier 1/);
});
