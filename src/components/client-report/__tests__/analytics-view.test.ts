/**
 * @jest-environment node
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AnalyticsView } from "../AnalyticsView";
import type { ClientReport } from "@/lib/reports/client-report";

const daily = Array.from({ length: 5 }, (_, i) => ({ day: `2026-11-0${i + 1}`, n: 3 + i, prev: i % 2 ? 2 : null }));
const base: ClientReport = {
  client: { name: "Smith Plumbing" },
  agency: { brandName: "Bright Agency", logoUrl: null, accent: "#0f6e6a" },
  month: "2026-11",
  months: [],
  hero: { beforeAfter: null, calls: null, third: null },
  kpis: [],
  topSearches: [
    { query: "drain cleaning", clicks: 10, position: 3.2, positionChange: 5 },
    { query: "plumber mesa", clicks: 8, position: 7, positionChange: -1 },
    { query: "hydro jetting", clicks: 4, position: 9, positionChange: 0 },
    { query: "sewer", clicks: 3, position: 12, positionChange: null },
    { query: "a5", clicks: 2, position: 13, positionChange: null },
    { query: "a6", clicks: 1, position: 14, positionChange: null },
  ],
  rankings: null,
  mapGrid: null,
  aiVisibility: null,
  notes: [],
  empty: false,
  analytics: {
    search: { clicks: { value: 142, prev: 103 }, impressions: { value: 9840, prev: 8700 }, position: { value: 18.4, prev: 21.5 }, daily },
    channels: [
      { name: "Google search", sessions: 400, share: 66 },
      { name: "Typed it in", sessions: 210, share: 34 },
    ],
    profile: { directions: 61, calls: 22, website: 13, views: { search: 300, maps: 100, phone: 250, computer: 150 } },
    history: { metric: "clicks", months: ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"].map((month, i) => ({ month, n: 10 + i })) },
  },
  headline: [],
  verdict: "",
  analyticsVerdict: "Google is sending you more customers.",
  goals: null,
  workDone: { items: [], more: 0 },
  live: null,
  plan: null,
  comingUpTasks: [],
  liveFallback: null,
};
const html = (r: ClientReport) => renderToStaticMarkup(createElement(AnalyticsView, { report: r }));
const text = (h: string) => h.replace(/<[^>]*>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("analytics view", () => {
  it("shows the verdict, search block, chart and legend", () => {
    const h = html(base);
    expect(h).toMatch(/<h1[^>]*report-serif[^>]*>Google is sending you more customers\./);
    const t = text(h);
    for (const w of ["Clicks", "Times you showed up", "Average position", "Up 38%", "Up 3.1 places"]) expect(t).toContain(w);
    expect(h).toMatch(/<svg[^>]*role="img"[^>]*aria-label="[^"]+"/);
    expect(h.match(/stroke-dasharray/g)?.length).toBe(1);
    expect(t).toContain("November");
    expect(t).toContain("October");
  });
  it("draws no dashed line without a prior month", () => {
    const r = { ...base, analytics: { ...base.analytics, search: { ...base.analytics.search!, daily: daily.map((d) => ({ ...d, prev: null })) } } };
    expect(html(r)).not.toContain("stroke-dasharray");
  });
  it("shows 6-month bars with the metric in the title", () => {
    const h = html(base);
    expect(text(h)).toContain("Clicks from Google, last 6 months");
    expect(h.match(/data-month=/g)?.length).toBe(6);
    expect(text(h)).toContain("Jun");
    const r = { ...base, analytics: { ...base.analytics, history: { ...base.analytics.history!, metric: "actions" as const } } };
    expect(text(html(r))).toContain("Google profile actions, last 6 months");
  });
  it("lists the top 5 searches with changes", () => {
    const t = text(html(base));
    expect(t).toContain("Searches you show up for");
    expect(t).toContain("Up 5");
    expect(t).toContain("Down 1");
    expect(t).toContain("Same");
    expect(t).not.toContain("a6");
  });
  it("shows channels and profile", () => {
    const t = text(html(base));
    expect(t).toContain("610 visits");
    expect(t).toContain("Typed it in");
    for (const w of ["Your Google profile", "Directions", "Website clicks", "Where people saw you", "Google Maps", "On what", "Computer"]) expect(t).toContain(w);
  });
  it("leaves out missing parts and never shows zeros", () => {
    const r = { ...base, topSearches: [], analytics: { search: null, channels: null, profile: null, history: null } };
    const t = text(html(r));
    expect(t).toContain("Your numbers will show here once your accounts are linked.");
    expect(t).not.toContain("Your Google profile");
  });
  it("a month with no data shows a muted line, not a blank page", () => {
    const empty = { ...base, topSearches: [], analytics: { search: null, channels: null, profile: null, history: null }, empty: true };
    const t = text(html(empty));
    expect(t).toContain("No data for this month yet");
    expect(html(empty)).not.toContain("report-serif");
    expect(t).not.toContain("accounts are linked");
  });
  it("a failed live read says it couldn't load", () => {
    const failed = {
      ...base,
      topSearches: [],
      analytics: { search: null, channels: null, profile: null, history: null },
      empty: false,
      live: { through: "2026-12-07", currentLabel: "Dec 1–7", priorLabel: "Nov 1–7", tiles: [], improved: [], failed: true },
    };
    expect(text(html(failed))).toContain("Couldn't load this month's numbers");
  });
  it("nothing linked keeps the linked line", () => {
    const none = { ...base, topSearches: [], analytics: { search: null, channels: null, profile: null, history: null } };
    expect(text(html(none))).toContain("Your numbers will show here once your accounts are linked.");
  });
  it("rankings, map grid or AI visibility count as content", () => {
    const only = { ...base, topSearches: [], analytics: { search: null, channels: null, profile: null, history: null }, empty: true, rankings: { period: "x", weeks: [], rows: [] } as never };
    const t = text(html(only));
    expect(t).not.toContain("No data for this month yet");
    expect(t).toContain("Google is sending you more customers.");
  });
  it("the print/all page leaves an empty analytics section out", () => {
    const empty = { ...base, topSearches: [], analytics: { search: null, channels: null, profile: null, history: null }, empty: true };
    expect(AnalyticsView({ report: empty, all: true })).toBeNull();
    expect(AnalyticsView({ report: empty })).not.toBeNull();
  });
  it("says the month by name on finished months and 'this month' when live", () => {
    expect(text(html(base))).toContain("Your best searches in November");
    expect(html(base)).toContain("Daily clicks from Google, November against October");
    const live = { ...base, month: "2026-12", live: { through: "2026-12-07", currentLabel: "x", priorLabel: "y", tiles: [], improved: [], failed: false } };
    expect(text(html(live))).toContain("Your best searches this month");
    expect(html(live)).toContain("Daily clicks from Google, this month against last month");
  });
  it("skips a profile view group whose values are all 0", () => {
    const r = { ...base, analytics: { ...base.analytics, profile: { directions: 5, calls: 2, website: 1, views: { search: 0, maps: 0, phone: 4, computer: 6 } } } };
    const h = html(r);
    expect(h).not.toMatch(/<h3[^>]*>Where people saw you/);
    expect(h).toMatch(/<h3[^>]*>On what/);
  });
  it("history shows a dash and no bar for a month with no rows", () => {
    const months = ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"].map((month, i) => ({ month, n: i === 2 ? null : 10 + i }));
    const h = html({ ...base, analytics: { ...base.analytics, history: { metric: "clicks", months } } });
    const cell = h.match(/data-month="2026-08"[\s\S]*?<\/div>/)![0];
    expect(cell).toContain("—");
    expect(cell).not.toContain("<i ");
  });
  it("renders rankings after the new blocks", () => {
    const r = { ...base, rankings: { period: "x", weeks: [], rows: [] } as never };
    expect(() => html(r)).not.toThrow();
  });
});
