import { buildAnalyticsVerdict, buildHeadline, buildVerdict } from "@/lib/reports/verdict";
import type { Headline, HeadlineKey } from "@/lib/reports/report-core";

const h = (key: HeadlineKey, value: number, prev: number | null): Headline => ({ key, label: "", value, prev });
const tile = (key: string, value: number | null, prev: number | null) => ({ key, label: key, value, prev });

describe("buildVerdict", () => {
  const live = (headline: Headline[]) => buildVerdict({ live: true, month: "2026-12", headline });
  it("live sentences", () => {
    expect(live([h("calls", 31, 25), h("gscClicks", 142, 103)])).toBe("More people found you on Google this month, and 6 more of them called.");
    expect(live([h("calls", 31, 30)])).toBe("1 more person called you this month.");
    expect(live([h("calls", 31, 25)])).toBe("6 more people called you this month.");
    expect(live([h("calls", 20, 25), h("leads", 18, 14)])).toBe("You got 4 more leads this month.");
    expect(live([h("leads", 9, 8)])).toBe("You got 1 more lead this month.");
    expect(live([h("gscClicks", 142, 103)])).toBe("More people found you on Google this month.");
    expect(live([h("gbpActions", 96, 86)])).toBe("More people took action on your Google profile this month.");
    expect(live([h("sessions", 610, 640)])).toBe("Here's how December is going.");
    expect(live([h("calls", 31, null)])).toBe("Here's how December is going.");
  });
  it("finished month", () => {
    expect(buildVerdict({ live: false, month: "2026-11", headline: [h("calls", 31, 25), h("gscClicks", 142, 103)] })).toBe("More people found you on Google in November, and 6 more of them called.");
    expect(buildVerdict({ live: false, month: "2026-11", headline: [] })).toBe("Here's how November went.");
    expect(buildVerdict({ live: false, month: "2026-11", headline: [h("gscClicks", 142, 103), h("calls", 31, 30)] })).toBe("More people found you on Google in November, and 1 more of them called.");
  });
});

describe("buildAnalyticsVerdict", () => {
  it("sentences", () => {
    expect(buildAnalyticsVerdict({ headline: [h("gscClicks", 142, 103)] })).toBe("Google is sending you more customers.");
    expect(buildAnalyticsVerdict({ headline: [h("sessions", 640, 610)] })).toBe("More people visited your website.");
    expect(buildAnalyticsVerdict({ headline: [] })).toBe("Here's where your customers came from.");
  });
});

describe("buildHeadline", () => {
  it("live: order, skips null, at most 4", () => {
    const live = { tiles: [tile("calls", 31, 25), tile("leads", null, null), tile("gscClicks", 142, 103), tile("sessions", 610, 640), tile("gbpActions", 96, 86), tile("spend", 900, 800)] };
    const out = buildHeadline({ live: live as never, kpis: [], hero: {} as never });
    expect(out.map((x) => x.key)).toEqual(["calls", "gscClicks", "sessions", "gbpActions"]);
    expect(out.map((x) => x.label)).toEqual(["Calls", "Clicks from Google", "Website visits", "Profile actions"]);
  });
  it("live: skips stale tiles and tiles with no data", () => {
    const live = { tiles: [{ ...tile("calls", 0, null), noData: true }, { ...tile("gscClicks", 90, null), stale: true }, tile("sessions", 610, 640)] };
    const out = buildHeadline({ live: live as never, kpis: [], hero: {} as never });
    expect(out.map((x) => x.key)).toEqual(["sessions"]);
  });
  it("monthly: calls from hero, rest from kpis", () => {
    const out = buildHeadline({
      live: null,
      hero: { calls: { value: 9, prev: 7 } } as never,
      kpis: [
        { key: "gscClicks", label: "x", value: 10, prev: null },
        { key: "sessions", label: "x", value: null, prev: null, reason: "r" },
        { key: "gbpActions", label: "x", value: 4, prev: 2 },
      ],
    });
    expect(out).toEqual([
      { key: "calls", label: "Calls", value: 9, prev: 7 },
      { key: "gscClicks", label: "Clicks from Google", value: 10, prev: null },
      { key: "gbpActions", label: "Profile actions", value: 4, prev: 2 },
    ]);
  });
});
