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
  liveFallback: null,
};
const html = (r: ClientReport) => renderToStaticMarkup(createElement(AnalyticsView, { report: r }));
const text = (h: string) => h.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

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
  it("renders rankings after the new blocks", () => {
    const r = { ...base, rankings: { period: "x", weeks: [], rows: [] } as never };
    expect(() => html(r)).not.toThrow();
  });
});
