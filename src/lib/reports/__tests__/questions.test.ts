import { applyShown, buildQuestions, shiftYear, shortName, type QuestionInputs } from "@/lib/reports/questions";
import type { ChannelTotals } from "@/lib/analytics-store/read";
import type { Rankings } from "@/lib/reports/sections";

describe("shortName", () => {
  it("shortens names to first name and last initial", () => {
    expect(shortName("Sam Whitfield")).toBe("Sam W.");
    expect(shortName("  sam  whitfield ")).toBe("Sam W.");
    expect(shortName("Ana")).toBe("Ana");
    expect(shortName("🔧 Joe Smith")).toBe("Joe S.");
    expect(shortName("Mary Ann van der Berg")).toBe("Mary B.");
    expect(shortName("O'Neil d'Arcy")).toBe("O'Neil D.");
    expect(shortName(null)).toBe("New customer");
    expect(shortName("   ")).toBe("New customer");
    expect(shortName("🔧")).toBe("New customer");
    expect(shortName("A".repeat(60)).length).toBeLessThanOrEqual(40);
  });

  it("never keeps an email or phone number", () => {
    expect(shortName("sam@example.com")).not.toMatch(/@/);
    expect(shortName("+1 555 123 4567")).toBe("New customer");
  });
});


const ch = (channel: ChannelTotals["channel"], results: number, spend = 0, resultsPrior = 0, spendPrior = 0): ChannelTotals => ({ channel, results, spend, resultsPrior, spendPrior });
const all = { lsa: true, ads: true, fb: true, gbp: true, gsc: true, ga: true } as const;
const none = {} as const;
function inputs(over: Partial<QuestionInputs> = {}): QuestionInputs {
  return {
    channels: [],
    channelsLastYear: null,
    gbpCalls: null,
    clicks: null,
    visits: null,
    covered: none,
    coveredLastYear: none,
    rows: none,
    names: [],
    rankings: null,
    reviews: null,
    ...over,
  };
}
const rankings = (top10: number, before: number) => ({ top10, before: { top3: 0, top10: before, secondPage: 0 } }) as unknown as Rankings;

describe("buildQuestions", () => {
  it("adds leads across channels in Local Services, Google Ads, Facebook order with cost per lead", () => {
    const q = buildQuestions(
      inputs({
        channels: [ch("google-ads", 9, 468, 7, 420), ch("facebook-ads", 4, 164), ch("lsa", 6, 228, 5, 225)],
        channelsLastYear: [ch("google-ads", 6), ch("facebook-ads", 3), ch("lsa", 5)],
        rows: all,
        covered: all,
        coveredLastYear: all,
      }),
    )!;
    expect(q.customers!.leads).toEqual({ value: 19, prev: 12, lastYear: 14 });
    expect(q.customers!.byChannel).toEqual([
      { channel: "lsa", n: 6 },
      { channel: "google-ads", n: 9 },
      { channel: "facebook-ads", n: 4 },
    ]);
    expect(q.value!.byChannel[0]).toEqual({ channel: "lsa", costPerLead: 38, prev: 45 });
    expect(q.value!.byChannel.map((c) => c.channel)).toEqual(["lsa", "google-ads", "facebook-ads"]);
  });

  it("lists only the channels the client has", () => {
    const q = buildQuestions(inputs({ channels: [ch("lsa", 6, 228)], rows: { lsa: true }, covered: { lsa: true } }))!;
    expect(q.customers!.byChannel).toEqual([{ channel: "lsa", n: 6 }]);
    expect(q.value!.byChannel).toHaveLength(1);
  });

  it("gives no cost per lead for a channel with results but no spend", () => {
    const q = buildQuestions(inputs({ channels: [ch("google-ads", 9, 0), ch("lsa", 2, 100)], rows: all }))!;
    expect(q.customers!.byChannel.map((c) => c.channel)).toContain("google-ads");
    expect(q.value!.byChannel.map((c) => c.channel)).toEqual(["lsa"]);
  });

  it("has no earlier figure when the earlier window isn't covered", () => {
    const q = buildQuestions(inputs({ channels: [ch("lsa", 6, 228, 5, 225)], channelsLastYear: [ch("lsa", 4)], rows: { lsa: true }, covered: { lsa: false }, coveredLastYear: { lsa: false } }))!;
    expect(q.customers!.leads).toEqual({ value: 6, prev: null, lastYear: null });
    expect(q.value!.byChannel[0].prev).toBeNull();
  });

  it("leaves out a channel with nothing stored, and has no leads with no channel left", () => {
    const q = buildQuestions(inputs({ channels: [ch("lsa", 0, 0)], rows: { lsa: false, gbp: true }, gbpCalls: { current: 3, prior: 0, lastYear: null }, covered: { gbp: true } }))!;
    expect(q.customers!.leads).toBeNull();
    expect(q.customers!.byChannel).toEqual([]);
    expect(q.value).toBeNull();
  });

  it("drops channels with no leads from the breakdown but keeps the total", () => {
    const q = buildQuestions(inputs({ channels: [ch("lsa", 3), ch("facebook-ads", 0, 50)], rows: all }))!;
    expect(q.customers!.leads!.value).toBe(3);
    expect(q.customers!.byChannel).toEqual([{ channel: "lsa", n: 3 }]);
  });

  it("rounds Google Ads conversions to whole leads", () => {
    const q = buildQuestions(inputs({ channels: [ch("google-ads", 8.6, 100)], rows: all }))!;
    expect(q.customers!.leads!.value).toBe(9);
  });

  it("reads Business Profile calls and needs stored rows", () => {
    expect(buildQuestions(inputs({ gbpCalls: { current: 11, prior: 9, lastYear: null }, rows: { gbp: true }, covered: { gbp: true } }))!.customers!.calls).toEqual({ value: 11, prev: 9, lastYear: null });
    expect(buildQuestions(inputs({ gbpCalls: { current: 11, prior: 9, lastYear: 7 }, rows: { gbp: true }, covered: { gbp: true }, coveredLastYear: { gbp: true } }))!.customers!.calls!.lastYear).toBe(7);
    expect(buildQuestions(inputs({ gbpCalls: { current: 11, prior: 9, lastYear: null }, rows: { gbp: false } }))).toBeNull();
  });

  it("shortens at most 8 Local Services names", () => {
    const names = Array.from({ length: 10 }, (_, i) => ({ name: i === 0 ? "sam whitfield" : null, at: `2026-11-${10 + i}T10:00:00.000Z` }));
    const q = buildQuestions(inputs({ channels: [ch("lsa", 10)], names, rows: { lsa: true } }))!;
    expect(q.customers!.latest).toHaveLength(8);
    expect(q.customers!.latest[0]).toEqual({ name: "Sam W.", at: "2026-11-10T10:00:00.000Z" });
    expect(q.customers!.latest[1].name).toBe("New customer");
  });

  it("fills Found on Google from rankings, reviews and traffic", () => {
    const q = buildQuestions(
      inputs({
        rankings: rankings(18, 14),
        reviews: { total: 214, average: 4.8234, inPeriod: 6, periodAverage: 5, awaiting: 0, awaitingRecent: [] },
        clicks: { current: 1284, prior: 1100 },
        visits: null,
        rows: { gsc: true },
        covered: { gsc: true },
      }),
    )!;
    expect(q.found!.pageOne).toEqual({ value: 18, prev: 14 });
    expect(q.found!.rating).toEqual({ average: 4.82, total: 214, newInPeriod: 6 });
    expect(q.found!.traffic).toEqual({ searchClicks: { value: 1284, prev: 1100 }, visits: null });
    expect(q.customers).toBeNull();
    expect(q.value).toBeNull();
  });

  it("is null with nothing at all", () => {
    expect(buildQuestions(inputs())).toBeNull();
  });
});

describe("applyShown", () => {
  const full = buildQuestions(
    inputs({
      channels: [ch("lsa", 6, 228)],
      gbpCalls: { current: 11, prior: 9, lastYear: null },
      clicks: { current: 100, prior: 90 },
      visits: { current: 500, prior: 400 },
      rows: all,
      covered: all,
    }),
  );

  it("hides the lines of unticked headline items", () => {
    const q = applyShown(full, new Set(["leads"]))!;
    expect(q.customers!.leads).toBeNull();
    expect(q.customers!.byChannel).toEqual([]);
    expect(q.customers!.calls).not.toBeNull();
    expect(applyShown(full, new Set(["calls"]))!.customers!.calls).toBeNull();
    expect(applyShown(full, new Set(["gscClicks"]))!.found!.traffic).toEqual({ searchClicks: null, visits: { value: 500, prev: 400 } });
    expect(applyShown(full, new Set(["gscClicks", "sessions"]))!.found).toBeNull();
  });

  it("drops a block with nothing left and handles older content", () => {
    expect(applyShown(full, new Set(["leads", "calls"]))!.customers).toBeNull();
    expect(applyShown(undefined, new Set())).toBeNull();
    expect(applyShown(full, new Set())).toEqual(full);
  });
});

describe("shiftYear", () => {
  it("moves every date back a calendar year", () => {
    const w = shiftYear({ currentStart: "2026-11-01", currentEnd: "2026-12-01", priorStart: "2026-10-02", priorEnd: "2026-11-01", days: 30 });
    expect(w).toEqual({ currentStart: "2025-11-01", currentEnd: "2025-12-01", priorStart: "2025-10-02", priorEnd: "2025-11-01", days: 30 });
    expect(shiftYear({ currentStart: "2028-02-29", currentEnd: "2028-03-01", priorStart: "2028-02-28", priorEnd: "2028-02-29", days: 1 }).currentStart).toBe("2027-02-28");
  });
});

describe("buildQuestions rounding", () => {
  it("the total is the sum of the rounded channels", () => {
    const q = buildQuestions(inputs({ channels: [ch("google-ads", 2.4, 0, 2.4), ch("facebook-ads", 2.4, 0, 2.4)], rows: all, covered: all }))!;
    expect(q.customers!.byChannel.map((c) => c.n)).toEqual([2, 2]);
    expect(q.customers!.leads).toMatchObject({ value: 4, prev: 4 });
  });
});
