import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { ClientReportView } from "@/components/client-report/ClientReportView";
import { reportLink } from "@/components/client-report/views";
import { NotActive } from "@/components/client-report/NotActive";
import type { ClientReport } from "@/lib/reports/client-report";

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
  rankings: { weeks: [{ top3: 1, top10: 2, top20: 1, rest: 0 }], top3: 1, top10: 3, gained: 1 },
  mapGrid: { links: [{ id: "l1", label: "Main street", url: null, keywordCount: 3, ranAt: "2026-11-20T00:00:00.000Z" }] },
  aiVisibility: { fetchedAt: "2026-11-20T00:00:00.000Z", engines: [{ engine: "Claude Haiku", mentioned: true }] },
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
};
const empty: ClientReport = {
  ...real,
  hero: { beforeAfter: null, calls: null, third: null },
  kpis: real.kpis.map((k) => ({ ...k, value: null, prev: null, reason: "No data for this month yet" })),
  topSearches: [],
  rankings: null,
  mapGrid: null,
  aiVisibility: null,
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
  it("a report with data but no rankings omits the rankings card", () => {
    const h = html(createElement(ClientReportView, { report: { ...real, rankings: null }, view: "all", linkFor: reportLink }));
    expect(text(h)).not.toContain("Where you show up on Google");
    expect(text(html(createElement(ClientReportView, { report: real, view: "all", linkFor: reportLink })))).toContain("Where you show up on Google");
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
});
