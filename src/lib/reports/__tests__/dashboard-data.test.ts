import { channelName, toChannels, toHistory, toProfile, toSearch } from "@/lib/reports/dashboard-data";
import type { GaSection, GbpSection, GscSection } from "@/lib/analytics/detailed-types";

const ga = (rows: [string, number][]) => ({ sessionsByChannel: rows.map(([channel, sessions]) => ({ channel, sessions })) }) as unknown as GaSection;

type Sum = { clicks: number; impressions: number; position: number };
const gsc = (cur: Sum, prior?: Sum, extra: Partial<GscSection> = {}) =>
  ({
    summary: { clicks: cur.clicks, impressions: cur.impressions, ctr: 0, avgPosition: cur.position },
    priorSummary: prior ? { clicks: prior.clicks, impressions: prior.impressions, ctr: 0, avgPosition: prior.position } : undefined,
    daily: [],
    ...extra,
  }) as unknown as GscSection;

const gbp = (c: Record<string, number>, hasData = true) =>
  ({ hasData, summary: { current: { views: 0, conversations: 0, bookings: 0, ...c }, prior: {} } }) as unknown as GbpSection;

const eachDay = (from: string, to: string) => {
  const out: string[] = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
};
const days = (from: string, to: string, clicks: number) => eachDay(from, to).map((date) => ({ date, clicks, impressions: clicks * 10, ctr: 0, position: 5 }));
const gbpDays = (from: string, to: string, actions: number) => eachDay(from, to).map((date) => ({ date, views: 1, actions }));

describe("channelName", () => {
  it("gives plain names", () => {
    expect(channelName("Organic Search")).toBe("Google search");
    expect(channelName("Direct")).toBe("Typed it in");
    expect(channelName("Organic Maps")).toBe("Google Maps");
    expect(channelName("Paid Search")).toBe("Ads");
    expect(channelName("Organic Social")).toBe("Social media");
    expect(channelName("Email")).toBe("Email");
    expect(channelName("Referral")).toBe("Other websites");
    expect(channelName("Unassigned")).toBe("Other websites");
  });
});

describe("toChannels", () => {
  it("merges, sorts, rounds shares and drops zero rows", () => {
    expect(toChannels(ga([["Organic Search", 280], ["Referral", 40], ["Unassigned", 20], ["Direct", 160], ["Paid Social", 0]]))).toEqual([
      { name: "Google search", sessions: 280, share: 56 },
      { name: "Typed it in", sessions: 160, share: 32 },
      { name: "Other websites", sessions: 60, share: 12 },
    ]);
  });
  it("is null with no section or no rows", () => {
    expect(toChannels(null)).toBeNull();
    expect(toChannels(ga([]))).toBeNull();
  });
});

describe("toSearch", () => {
  const cur = { clicks: 142, impressions: 9840, position: 18.4 };
  const prior = { clicks: 103, impressions: 8790, position: 21.5 };
  it("uses the prior summary only when the earlier period is covered", () => {
    expect(toSearch(gsc(cur, prior), true)!.clicks).toEqual({ value: 142, prev: 103 });
    expect(toSearch(gsc(cur, prior), false)!.clicks).toEqual({ value: 142, prev: null });
    expect(toSearch(gsc(cur, prior), true)!.position).toEqual({ value: 18.4, prev: 21.5 });
  });
  it("is null with nothing", () => {
    expect(toSearch(gsc({ clicks: 0, impressions: 0, position: 0 }), true)).toBeNull();
    expect(toSearch(null, true)).toBeNull();
  });
  it("aligns the prior daily line by index, null past its end", () => {
    const s = toSearch(
      gsc(cur, prior, { daily: days("2026-11-01", "2026-11-03", 5), dailyPriorClicks: [{ value: 4 }, { value: 6 }] }),
      true,
    )!;
    expect(s.daily).toEqual([
      { day: "2026-11-01", n: 5, prev: 4 },
      { day: "2026-11-02", n: 5, prev: 6 },
      { day: "2026-11-03", n: 5, prev: null },
    ]);
  });
});

describe("toProfile", () => {
  it("splits views two ways", () => {
    expect(toProfile(gbp({ viewsSearch: 1660, viewsMaps: 650, viewsMobile: 1590, viewsDesktop: 720, directions: 61, calls: 22, websiteClicks: 13 }))).toEqual({
      directions: 61,
      calls: 22,
      website: 13,
      views: { search: 1660, maps: 650, phone: 1590, computer: 720 },
    });
  });
  it("is null without data", () => {
    expect(toProfile(null)).toBeNull();
    expect(toProfile(gbp({ calls: 1 }, false))).toBeNull();
  });
});

describe("toHistory", () => {
  it("covers the last 6 months from the first stored day", () => {
    expect(toHistory(days("2026-07-01", "2026-11-30", 3), [], "2026-11")).toEqual({
      metric: "clicks",
      months: [
        { month: "2026-07", n: 93 },
        { month: "2026-08", n: 93 },
        { month: "2026-09", n: 90 },
        { month: "2026-10", n: 93 },
        { month: "2026-11", n: 90 },
      ],
    });
  });
  it("falls back to profile actions", () => {
    expect(toHistory([], gbpDays("2026-09-01", "2026-11-30", 2), "2026-11")!.metric).toBe("actions");
  });
  it("a month with no stored rows is null, never 0", () => {
    const rows = [...days("2026-07-01", "2026-07-31", 3), ...days("2026-09-01", "2026-11-30", 3)];
    const h = toHistory(rows, [], "2026-11")!;
    expect(h.months.find((m) => m.month === "2026-08")).toEqual({ month: "2026-08", n: null });
    expect(h.months.find((m) => m.month === "2026-07")!.n).toBe(93);
  });
  it("is null with fewer than 2 months", () => {
    expect(toHistory(days("2026-11-01", "2026-11-30", 3), [], "2026-11")).toBeNull();
    expect(toHistory([], [], "2026-11")).toBeNull();
  });
});
