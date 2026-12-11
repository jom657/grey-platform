// @react-email/components does not resolve in this worktree: plain elements stand in for it.
/* eslint-disable @typescript-eslint/no-require-imports */
jest.mock("@react-email/components", () => {
  const R = require("react");
  const el = (tag: string) => ({ children, href, alt }: { children?: unknown; href?: string; alt?: string }) => R.createElement(tag, { href, alt }, children);
  return { Body: el("div"), Container: el("div"), Head: el("div"), Hr: el("hr"), Html: el("div"), Img: el("img"), Link: el("a"), Preview: el("div"), Section: el("div"), Text: el("p"), Button: el("a") };
}, { virtual: true });

import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { MonthlyReportEmail, monthlyReportText } from "@/lib/email-templates/monthly-report";
import { ClientReportView } from "@/components/client-report/ClientReportView";
import { reportLink } from "@/components/client-report/views";
import { NotActive } from "@/components/client-report/NotActive";
import type { ClientReport } from "@/lib/reports/client-report";
import type { MapGridView } from "@/lib/map-grids/types";
import { ClientAnalyticsView } from "@/components/client-report/ClientAnalyticsView";
import { emptyDetailedAnalytics } from "@/lib/analytics-store/read";
import type { ClientLiveAnalytics } from "@/lib/reports/live-analytics";
import type { ClientSource } from "@/components/client-report/views";
// The live LSA panel reads through a server action (and next-auth); the client report never renders it.

jest.mock("@/lib/analytics-store/db", () => ({ withReader: jest.fn(), withTenantRead: jest.fn() }));

const BANNED = /reporting ceo|agency seo|magnet|info@team\.marketing/i;

const real: ClientReport = {
  client: { name: "Smith Plumbing" },
  agency: { brandName: "Bright Agency", logoUrl: null, accent: "#0f6e6a" },
  month: "2026-11",
  months: ["2026-11", "2026-10"],
  hero: {
    beforeAfter: { from: 200, to: 300, fromMonth: "2026-06" },
    calls: { value: 22, prev: 18 },
    third: { label: "Website sessions", value: 900, prev: 800 },
  },
  kpis: [
    { key: "gscClicks", label: "Search clicks", value: 300, prev: 200 },
    { key: "sessions", label: "Website sessions", value: null, prev: null, reason: "Google Analytics isn't connected" },
    { key: "gbpActions", label: "Profile actions", value: 20, prev: 30 },
  ],
  topSearches: [{ query: "plumber near me", clicks: 40, position: 3.2, positionChange: 1 }],
  notes: [{ body: "Rankings improved.", createdAt: "2026-12-02T00:00:00.000Z" }],
  empty: false,
  analytics: { search: null, channels: null, profile: null, history: null },
  headline: [],
  verdict: "",
  analyticsVerdict: "",
  goals: null,
  workDone: { items: [], more: 0 },
  live: null,
  plan: null,
  comingUpTasks: [],
  liveFallback: null,
  published: null,
  publishedMonths: [],
};
const empty: ClientReport = {
  ...real,
  hero: { beforeAfter: null, calls: null, third: null },
  kpis: real.kpis.map((k) => ({ ...k, value: null, prev: null, reason: "No data for this month yet" })),
  topSearches: [],
  notes: [],
  empty: true,
  analytics: { search: null, channels: null, profile: null, history: null },
  headline: [],
  verdict: "",
  analyticsVerdict: "",
  goals: null,
};

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const text = (h: string) => h.replace(/<[^>]*>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("client report shows no platform brand", () => {
  it("real report", () => {
    const h = html(createElement(ClientReportView, { report: real, view: "all", linkFor: reportLink }));
    expect(h).not.toMatch(BANNED);
    expect(h).toContain("Prepared by Bright Agency");
    expect(h).toContain("--report-accent");
    expect(h).not.toMatch(/#F40300|#A80000/i);
  });
  it("each view, with goals, work, plan and notes", () => {
    const full: ClientReport = {
      ...real,
      verdict: "More people found you on Google in November.",
      headline: [{ key: "calls", label: "Calls", value: 22, prev: 18 }],
      goals: {
        goal: "Be the first plumber in Mesa.",
        strategy: "Service pages first.",
        roadmap: { d90: "Fix the site.", m3to6: null, m7to9: "Convert visits.", m12: null },
        progress: { phase: 1, month: 5, monthOfPhase: 2, fill: 0.4 },
        startedOn: "2026-07-20",
      },
      workDone: { items: [{ day: "2026-11-20", kind: "MANUAL", text: "Added a citation", url: null, ref: null }], more: 1 },
      plan: { body: "Two more pages.", updatedAt: "2026-11-25T00:00:00.000Z" },
      liveFallback: { startsOn: null },
    };
    for (const view of ["overview", "analytics", "work"] as const) {
      const h = html(createElement(ClientReportView, { report: full, view, linkFor: reportLink }));
      expect(h).not.toMatch(BANNED);
      expect(h).not.toMatch(/#F40300|#A80000/i);
    }
    const w = text(html(createElement(ClientReportView, { report: full, view: "work", linkFor: reportLink })));
    expect(w).toContain("Be the first plumber in Mesa.");
    expect(w).toContain("Bright Agency, Dec 2, 2026");
  });
  it("map grids show on the overview and the PDF, never on Work, with no platform or provider name", () => {
    const snap = { ranAt: "2026-11-20T00:00:00.000Z", ranks: [1, 4, null, 2, 12, 3, 8, null, 21], avgRank: 6.8, top3: 3, solv: 0.33 };
    const grid: MapGridView = {
      gridId: "g1", label: "Main location", businessName: "Smith Plumbing", address: "Mesa, AZ", placeId: null, cid: null,
      centerLat: 33.4, centerLng: -111.8, gridSize: 3, radiusMiles: 3, keywords: ["plumber near me"], active: true, nextRunAt: null,
      running: false, lastError: null, canRunNow: false, runNowBlockedReason: null, costPerScanUsd: 0,
      points: Array.from({ length: 9 }, (_, i) => [33.4 + i * 0.01, -111.8] as [number, number]),
      keywordsView: [{ keyword: "plumber near me", latest: snap, before: null }], competitors: null,
    };
    const withGrid: ClientReport = { ...real, mapGrids: [grid] };
    for (const view of ["overview", "all"] as const) {
      const t = text(html(createElement(ClientReportView, { report: withGrid, view, linkFor: reportLink })));
      expect(t).toContain("Map rankings");
      expect(t).toContain("plumber near me");
      expect(t).not.toMatch(BANNED);
      expect(t).not.toMatch(/SEO Utils|DataForSEO|Run now/i);
    }
    // On screen the Overview has the summary and links to Analytics → Map Tracker; the PDF keeps the heatmaps.
    const overview = html(createElement(ClientReportView, { report: withGrid, view: "overview", linkFor: reportLink }));
    expect(overview).toContain("See Map Tracker");
    expect(overview).toContain("source=map");
    expect(overview).not.toContain("Latest map rank grid");
    const pdf = html(createElement(ClientReportView, { report: withGrid, view: "all", linkFor: reportLink }));
    expect(pdf).toContain("Latest map rank grid for plumber near me");
    expect(pdf).not.toContain("See Map Tracker");
    expect(text(html(createElement(ClientReportView, { report: withGrid, view: "work", linkFor: reportLink })))).not.toContain("Map rankings");
    expect(text(html(createElement(ClientReportView, { report: real, view: "overview", linkFor: reportLink })))).not.toContain("Map rankings");
  });
  it("AI visibility shows in Found on Google on the overview and the PDF, with engine names and no provider or model name", () => {
    const withAi: ClientReport = {
      ...real,
      aiVisibility: {
        found: 9, answers: 30, prevScore: 0.2, shown: true, checkedOn: "2026-11-02",
        engines: [{ engine: "chatgpt", found: 4, answers: 10 }, { engine: "gemini", found: 2, answers: 10 }, { engine: "ai_mode", found: 3, answers: 10 }],
        foundFor: ["What's the best plumber company in Mesa, AZ?"],
      },
    };
    for (const view of ["overview", "all"] as const) {
      const t = text(html(createElement(ClientReportView, { report: withAi, view, linkFor: reportLink })));
      expect(t).toContain("In AI answers");
      expect(t).toContain("of 30 AI answers recommend you");
      expect(t).toContain("+10 pts since last month");
      expect(t).toContain("ChatGPT 4/10");
      expect(t).toContain("Google AI Mode 3/10");
      expect(t).toContain("What's the best plumber company in Mesa, AZ?");
      expect(t).not.toMatch(BANNED);
      expect(t).not.toMatch(/DataForSEO|gpt-4|gemini-2|claude|Refresh|cost/i);
    }
    expect(text(html(createElement(ClientReportView, { report: withAi, view: "work", linkFor: reportLink })))).not.toContain("In AI answers");
    const hidden: ClientReport = { ...withAi, aiVisibility: { ...withAi.aiVisibility!, shown: false } };
    expect(text(html(createElement(ClientReportView, { report: hidden, view: "overview", linkFor: reportLink })))).not.toContain("In AI answers");
  });
  it("empty report: says so and shows no standalone 0", () => {
    const h = html(createElement(ClientReportView, { report: empty, view: "all", linkFor: reportLink }));
    expect(h).not.toMatch(BANNED);
    expect(text(h)).toContain("No data for this month yet");
    expect(text(h)).not.toMatch(/(^|\s)0(\s|$)/);
  });
  it("this month (live) and its fallback", () => {
    const workDone: ClientReport["workDone"] = {
      items: [
        { day: "2026-12-02", kind: "BLOG_POST", text: "Blog post: Spring tips", url: "https://example.com/b", shares: [{ channel: "Facebook", url: "https://facebook.com/p", refId: "s1" }], ref: { kind: "BLOG_POST", refId: "b1" } },
        { day: "2026-12-01", kind: "MANUAL", text: "Added a citation", url: null, ref: null },
      ],
      more: 2,
    };
    const live: ClientReport = {
      ...real,
      month: "2026-12",
      kpis: [],
      hero: { ...real.hero, calls: null, third: null },
      workDone,
      plan: { body: "Two more blog posts.", updatedAt: "2026-12-03T00:00:00.000Z" },
      live: {
        through: "2026-12-07",
        currentLabel: "Dec 1–7",
        priorLabel: "Nov 1–7",
        tiles: [{ key: "calls", label: "Calls", value: 9, prev: 8 }],
        improved: ["Search clicks up 18%"],
        failed: false,
      },
    };
    const h = html(createElement(ClientReportView, { report: live, view: "all", linkFor: reportLink }));
    expect(text(h)).toContain("What we did");
    expect(h).not.toMatch(BANNED);
    expect(h).not.toMatch(/#F40300|#A80000/i);
    const fb = html(createElement(ClientReportView, { report: { ...real, workDone, plan: live.plan, liveFallback: { startsOn: "2026-12-04" } }, view: "all", linkFor: reportLink }));
    expect(text(fb)).toContain("This month starts showing on");
    expect(fb).not.toMatch(BANNED);
  });
  it("not active", () => {
    const h = html(createElement(NotActive));
    expect(h).not.toMatch(BANNED);
    expect(text(h)).toContain("This report link isn't active. Ask your agency for a new one.");
  });
  describe("live analytics view", () => {
    const z = { current: 0, prior: 0, deltaPct: null };
    const d = emptyDetailedAnalytics("Smith Plumbing");
    const live: ClientLiveAnalytics = {
      windowLabel: "Last 30 days",
      kpis: {
        spend: { current: 120, prior: 100, deltaPct: 20, fb: 20, google: 100, lsa: 0 },
        leads: { ...z, ghlForms: 0, lsa: 0 },
        calls: { ...z, available: false },
        sessions: { current: 900, prior: 800, deltaPct: 13 },
        gscClicks: { current: 300, prior: 200, deltaPct: 50 },
        gscImpressions: { current: 9000, prior: 8000, deltaPct: 13 },
        gbpActions: { ...z, hasData: false },
        leadsByDay: [],
      },
      detailed: {
        ...d,
        ghlCalls: { ...d.ghlCalls, available: true, summary: { ...d.ghlCalls.summary, total: 3 } },
        lsa: { ...d.lsa, customerIds: ["123-456-7890"] },
        gsc: { ...d.gsc, strikingKeywords: [], ctrOutliers: [], cannibalization: [] },
        ghlForms: { ...d.ghlForms, daily: [{ date: "2026-11-02", count: 2 }, { date: "2026-11-03", count: 1 }] },
      },
      highlights: { beforeAfter: { fromMonth: "2026-06", from: 200, toMonth: "2026-11", to: 300 }, rankings: null },
      links: { fb: true, googleAds: true, lsa: true, ghl: true, ga: true, gsc: true, gbp: false, geogrid: false, adviceLocal: false },
      sources: ["overview", "gsc", "ga", "gbp", "google", "fb", "lsa", "calls", "ghl"],
      mapGrids: [],
    };
    const NOT_FOR_CLIENTS = /Open in|Resume|Filter|Export|Re-run|vs equal-length prior period|Not connected|LSA customer ID|#E5383B|#F28B8C/i;

    it("every source tab: no platform brand, no team chrome, agency accent only", () => {
      for (const source of live.sources as ClientSource[]) {
        const h = html(createElement(ClientAnalyticsView, { data: live, source, window: "30d", linkFor: reportLink }));
        expect(h).not.toMatch(BANNED);
        expect(h).not.toMatch(/#F40300|#A80000/i);
        expect(text(h)).not.toMatch(NOT_FOR_CLIENTS);
        expect(h).toContain("analytics-stage");
      }
    });
    it("the Search Console tab leaves out the agency's fix-it lists", () => {
      const t = text(html(createElement(ClientAnalyticsView, { data: live, source: "gsc", window: "30d", linkFor: reportLink })));
      expect(t).toContain("Google search");
      expect(t).not.toMatch(/Striking distance|CTR opportunities|cannibalization|Competing pages/i);
    });
    it("the Forms and calls tab never names the CRM vendor", () => {
      const t = text(html(createElement(ClientAnalyticsView, { data: live, source: "ghl", window: "30d", linkFor: reportLink })));
      expect(t).toContain("Daily submissions");
      expect(t).not.toMatch(/GHL|HighLevel/i);
    });
    it("tabs and period are links, and the overview shows spend", () => {
      const h = html(createElement(ClientAnalyticsView, { data: live, source: "overview", window: "7d", linkFor: reportLink }));
      expect(h).toContain('href="?view=analytics&amp;source=gsc&amp;window=7d"');
      expect(h).toContain('href="?view=analytics"');
      expect(text(h)).toContain("Google search");
      expect(text(h)).toContain("This month");
      expect(text(h)).toContain("Ad spend");
    });
    it("no data says so", () => {
      const h = html(createElement(ClientAnalyticsView, { data: null, source: "overview", window: "30d", linkFor: reportLink }));
      expect(text(h)).toContain("No data yet");
    });
    it("inside the report: the analytics view and the PDF (overview at 30 days, no tabs)", () => {
      const a = html(createElement(ClientReportView, { report: real, view: "analytics", linkFor: reportLink, analytics: { data: live, source: "gsc", window: "7d" } }));
      expect(a).not.toMatch(BANNED);
      expect(text(a)).toContain("Google search");
      const pdf = html(createElement(ClientReportView, { report: real, view: "all", linkFor: reportLink, analytics: { data: live, source: "gsc", window: "7d" } }));
      expect(text(pdf)).toContain("Last 30 days");
      expect(pdf).not.toContain('aria-label="Analytics sources"');
      expect(pdf).not.toMatch(BANNED);
      const none = html(createElement(ClientReportView, { report: real, view: "analytics", linkFor: reportLink }));
      expect(text(none)).toContain("No data yet");
    });
  });
});

describe("monthly report email shows no platform brand", () => {
  const props = {
    brand: { name: "Bright Agency", logoUrl: null },
    month: "2026-11",
    verdict: "More people called you.",
    headline: [{ label: "Calls", value: 22, prev: 18 }],
    work: ["Added a citation"],
    url: "https://app.test/r/abc123",
  };
  it("has the agency brand, the link and the button, and none of the blocked words", () => {
    const h = html(MonthlyReportEmail(props));
    expect(h).toContain("Bright Agency");
    expect(h).toContain('href="https://app.test/r/abc123"');
    expect(text(h)).toContain("See your report");
    expect(h).not.toMatch(BANNED);
    const t = monthlyReportText(props);
    expect(t).toContain("Bright Agency");
    expect(t).toContain("https://app.test/r/abc123");
    expect(t).not.toMatch(BANNED);
  });
  it("an empty month still renders", () => {
    const h = html(MonthlyReportEmail({ ...props, verdict: "", headline: [], work: [] }));
    expect(h).toContain("See your report");
    expect(h).not.toMatch(BANNED);
  });
});
