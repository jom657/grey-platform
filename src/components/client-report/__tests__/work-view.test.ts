/**
 * @jest-environment node
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { WorkView } from "../WorkView";
import { ClientReportView } from "../ClientReportView";
import { reportLink } from "../views";
import type { ClientReport, ReportGoals } from "@/lib/reports/client-report";
import { emptyDetailedAnalytics } from "@/lib/analytics-store/read";
import { NO_LINKS } from "@/lib/analytics/types";
import type { ClientLiveAnalytics, ClientReportAnalytics } from "@/lib/reports/live-analytics";

jest.mock("@/lib/analytics-store/db", () => ({ withReader: jest.fn(), withTenantRead: jest.fn() }));
// The live LSA panel reads through a server action (and next-auth); the client report never renders it.
jest.mock("@/components/analytics/LsaKpiPanel", () => ({ LsaKpiPanel: () => null }));

const item = (day: string, text: string, extra: object = {}) => ({ day, kind: "MANUAL" as const, text, url: null, ref: null, ...extra });
const base: ClientReport = {
  client: { name: "Smith Plumbing" },
  agency: { brandName: "Bright Agency", logoUrl: null, accent: "#0f6e6a" },
  month: "2026-11",
  months: [],
  hero: { beforeAfter: null, calls: null, third: null },
  kpis: [],
  topSearches: [],
  notes: [
    { body: "First note.", createdAt: "2026-11-05T00:00:00.000Z" },
    { body: "Second note.", createdAt: "2026-11-20T00:00:00.000Z" },
  ],
  empty: false,
  analytics: { search: null, channels: null, profile: null, history: null },
  headline: [],
  verdict: "",
  analyticsVerdict: "",
  goals: null,
  workDone: {
    items: [item("2026-11-27", "Wrote a page"), item("2026-11-26", "Fixed a link"), item("2026-11-12", "Replied to reviews"), item("2026-11-03", "Audit")],
    more: 0,
  },
  live: null,
  plan: null,
  comingUpTasks: [],
  liveFallback: null,
  published: null,
  publishedMonths: [],
};
const goals: ReportGoals = {
  goal: "Be the first plumber in Mesa.",
  strategy: "Service pages first.",
  roadmap: { d90: "Fix the site.", m3to6: null, m7to9: "Convert visits.", m12: "Hold the top." },
  progress: { phase: 0, month: 2, monthOfPhase: 2, fill: 0.5 },
  startedOn: "2026-10-20",
};
const liveReport: ClientReport = {
  ...base,
  month: "2026-12",
  live: { through: "2026-12-07", currentLabel: "Dec 1–7", priorLabel: "Nov 1–7", tiles: [], improved: [], failed: false },
  plan: { body: "Two more pages.", updatedAt: "2026-12-03T10:00:00.000Z" },
  workDone: { items: [item("2026-12-08", "This week thing"), item("2026-12-03", "Last week thing")], more: 3 },
};

const html = (r: ClientReport, today = "2026-12-09") => renderToStaticMarkup(createElement(WorkView, { report: r, today }));
const text = (h: string) => h.replace(/<[^>]*>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("work and goals view", () => {
  it("with goals: the goal is the serif h1, the plan and strategy show", () => {
    const h = html({ ...base, goals });
    expect(h).toMatch(/<h1 class="report-serif[^"]*">Be the first plumber in Mesa\./);
    expect(text(h)).toContain("The plan");
    expect(text(h)).toContain("Started October 20, 2026");
    expect(text(h)).toContain("How we'll get there");
    expect(text(h)).toContain("Service pages first.");
  });

  it("roadmap is an ol of four labelled steps, a null step keeps its label", () => {
    const h = html({ ...base, goals });
    const ol = h.match(/<ol[\s\S]*?<\/ol>/)![0];
    expect(ol.match(/<li /g)).toHaveLength(4);
    for (const l of ["First 90 days", "Months 3 to 6", "Months 7 to 9", "Month 12 and on"]) expect(text(ol)).toContain(l);
    expect(text(ol)).toContain("Fix the site.");
    expect(text(ol)).toContain("Convert visits.");
    expect(text(ol)).toContain("Hold the top.");
    expect(text(ol)).toContain("Months 3 to 6 Months 7 to 9");
  });

  it("marks done and current steps", () => {
    const later = html({ ...base, goals: { ...goals, progress: { phase: 2, month: 8, monthOfPhase: 2, fill: 0.4 } } });
    expect(later.match(/data-state="done"/g)).toHaveLength(2);
    expect(later.match(/data-state="current"/g)).toHaveLength(1);
    expect(text(later)).toContain("You're here: month 8");
    expect(text(later)).not.toContain("of 3");
    const first = html({ ...base, goals });
    expect(first.match(/data-state="done"/g)).toBeNull();
    expect(text(first)).toContain("You're here: month 2 of 3");
  });

  it("no strategy: no 'How we'll get there'", () => {
    expect(text(html({ ...base, goals: { ...goals, strategy: null } }))).not.toContain("How we'll get there");
  });

  it("without goals: no goal h1 or plan, the period line is the heading", () => {
    const h = html(base);
    expect(h).toMatch(/<h1[^>]*>Work done in November/);
    expect(h).not.toMatch(/<h1 class="report-serif/);
    expect(text(h)).not.toContain("The plan");
    expect(text(html(liveReport))).toContain("Work done so far this month");
    expect(text(html({ ...liveReport, goals }))).not.toContain("Work done so far this month");
  });

  it("goals but no goal text: still no plan section heading from goals", () => {
    const h = html({ ...base, goals: { ...goals, goal: null, strategy: null, roadmap: { d90: null, m3to6: null, m7to9: null, m12: null } } });
    expect(h).not.toContain("<ol");
  });

  it("a strategy or roadmap without a written goal shows no plan and no strategy", () => {
    const h = text(html({ ...base, goals: { ...goals, goal: null } }));
    expect(h).not.toContain("The plan");
    expect(h).not.toContain("Service pages first.");
    expect(h).not.toContain("Fix the site.");
    expect(h).toContain("Wrote a page");
  });

  it("future roadmap steps have a visible ring and fill", () => {
    const ol = html({ ...base, goals }).match(/<ol[\s\S]*?<\/ol>/)![0];
    expect(ol).toContain("border-muted-foreground/60 bg-muted");
  });

  it("work done groups by week, newest first, with every item", () => {
    const h = text(html(base));
    expect(h).toContain("Nov 23 to Nov 29");
    expect(h).toContain("Nov 9 to Nov 15");
    expect(h).toContain("Nov 2 to Nov 8");
    expect(h.indexOf("Nov 23 to Nov 29")).toBeLessThan(h.indexOf("Nov 9 to Nov 15"));
    expect(h.indexOf("Nov 9 to Nov 15")).toBeLessThan(h.indexOf("Nov 2 to Nov 8"));
    for (const t of ["Wrote a page", "Fixed a link", "Replied to reviews", "Audit"]) expect(h).toContain(t);
    expect(h).not.toContain("This week");
  });

  it("live: the current ISO week is 'This week'; more shows an And line", () => {
    const h = text(html(liveReport));
    expect(h).toContain("This week");
    expect(h).toContain("Nov 30 to Dec 6");
    expect(h).toContain("And 3 more");
  });

  it("coming up (live and fallback) and every note", () => {
    expect(text(html(liveReport))).toContain("Two more pages.");
    const fb = html({ ...base, plan: liveReport.plan, workDone: liveReport.workDone, liveFallback: { startsOn: null } });
    expect(text(fb)).toContain("Two more pages.");
    expect(fb).toMatch(/<h1[^>]*>Work done so far this month/);
    expect(text(fb)).toContain("This week");
    expect(text(html({ ...base, plan: liveReport.plan }))).not.toContain("Coming up");
    const h = text(html(base));
    expect(h).toContain("First note.");
    expect(h).toContain("Second note.");
    expect(h).toContain("Bright Agency, Nov 20, 2026");
  });
});

describe("all views", () => {
  const all = (r: ClientReport, analytics?: ClientReportAnalytics) =>
    renderToStaticMarkup(createElement(ClientReportView, { report: r, view: "all", linkFor: reportLink, analytics }));
  it("renders overview, analytics (live, 30 days), work in order", () => {
    const z = { current: 0, prior: 0, deltaPct: null };
    const data: ClientLiveAnalytics = {
      windowLabel: "Last 30 days",
      kpis: {
        spend: { ...z, fb: 0, google: 0, lsa: 0 },
        leads: { ...z, ghlForms: 0, lsa: 0 },
        calls: { ...z, available: false },
        sessions: { ...z },
        gscClicks: { current: 40, prior: 20, deltaPct: 100 },
        gscImpressions: { ...z },
        gbpActions: { ...z, hasData: false },
        leadsByDay: [],
      },
      detailed: emptyDetailedAnalytics("Smith Plumbing"),
      highlights: { beforeAfter: null, rankings: null },
      links: { ...NO_LINKS, gsc: true },
      sources: ["overview", "gsc"],
      mapGrids: [],
    };
    const h = all({ ...base, verdict: "More people found you.", goals }, { data, source: "gsc", window: "7d" });
    const sections = h.match(/<section class="report-view/g) ?? [];
    expect(sections).toHaveLength(3);
    expect(h.indexOf("Last 30 days")).toBeGreaterThan(h.indexOf("More people found you."));
    expect(h.indexOf("Last 30 days")).toBeLessThan(h.indexOf("The plan"));
    expect(h.indexOf("More people found you.")).toBeLessThan(h.indexOf("The plan"));
  });
  it("no empty report-view section (it would force a blank printed page)", () => {
    const h = all({ ...base, empty: true, notes: [], workDone: { items: [], more: 0 } });
    expect(h.match(/<section class="report-view/g)).toHaveLength(2); // no analytics data, so no section
    for (const m of h.matchAll(/<section class="report-view[^"]*">([\s\S]*?)<\/section>/g)) expect(m[1].trim()).not.toBe("");
    expect(h).not.toMatch(/<section class="report-view[^"]*"><\/section>/);
  });
});
