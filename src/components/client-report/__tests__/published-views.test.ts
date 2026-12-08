/**
 * @jest-environment node
 */
// The client's link on a published monthly report: the agency's frozen words, numbers and work.
// ClientReportView pulls in the analytics components, whose imports reach next-auth and Prisma.
jest.mock("@/lib/auth", () => ({}));
jest.mock("@/lib/prisma", () => new Proxy({}, { get: () => jest.fn() }));
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { OverviewView } from "../OverviewView";
import { WorkView } from "../WorkView";
import { ReportHeader } from "../ReportHeader";
import { ClientReportView } from "../ClientReportView";
import { reportLink } from "../views";
import type { ClientReport } from "@/lib/reports/client-report";

const published: ClientReport = {
  client: { name: "Smith Plumbing" },
  agency: { brandName: "Bright Agency", logoUrl: null, accent: "#0f6e6a" },
  month: "2026-11",
  months: ["2026-11", "2026-10", "2026-09"],
  hero: { beforeAfter: null, calls: null, third: null },
  kpis: [],
  topSearches: [],
  notes: [],
  empty: false,
  analytics: { search: null, channels: null, profile: null, history: null },
  headline: [
    { key: "calls", label: "Calls", value: 31, prev: 25 },
    { key: "gscClicks", label: "Clicks from Google", value: 142, prev: 103 },
  ],
  verdict: "More calls came in this November.",
  analyticsVerdict: "",
  goals: {
    goal: "Be the first plumber in Mesa.",
    strategy: "Local pages and reviews.",
    roadmap: { d90: null, m3to6: null, m7to9: null, m12: null },
    progress: { phase: 1, month: 5, monthOfPhase: 2, fill: 0.5 },
    startedOn: "2026-07-20",
  },
  workDone: {
    items: [
      { day: "2026-11-20", kind: "MANUAL", text: "Added a citation", url: null, ref: null },
      { day: "2026-11-03", kind: "BLOG_POST", text: "Water heater guide", url: "https://example.com/a", ref: null },
    ],
    more: 0,
  },
  live: null,
  plan: null,
  comingUpTasks: [],
  liveFallback: null,
  published: {
    summary: "Calls rose with the new service pages.",
    improved: ["Calls went up by 6", "Two searches reached the top 3", "Line 3", "Line 4", "Line 5"],
    comingUp: "Two more service pages.",
    note: "Thanks for sending the photos.",
    publishedAt: "2026-12-05T15:00:00.000Z",
    periodLabel: "Nov 1–30, 2026",
  },
  publishedMonths: ["2026-11", "2026-09"],
};

const emptyPublished: ClientReport = {
  ...published,
  headline: [],
  verdict: "",
  goals: null,
  workDone: { items: [], more: 0 },
  published: { summary: "", improved: [], comingUp: "", note: "", publishedAt: "2026-12-05T15:00:00.000Z", periodLabel: "Nov 1–30, 2026" },
};

const text = (h: string) => h.replace(/<[^>]*>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const overview = (r: ClientReport) => renderToStaticMarkup(createElement(OverviewView, { report: r, linkFor: reportLink }));

describe("published overview", () => {
  it("OverviewView in published mode renders summary, improved, coming up and the note signed with the brand", () => {
    const t = text(overview(published));
    expect(t).toContain("Nov 1–30, 2026");
    expect(overview(published)).toMatch(/<h1 class="report-serif[^"]*">More calls came in this November\./);
    expect(t).toContain("Calls rose with the new service pages.");
    expect(t).toContain("What improved");
    expect(t).toContain("Compared with the period before");
    expect(t).toContain("Line 5"); // all five of the agency's lines
    expect(t).toContain("What we did");
    expect(t).toContain("2 things in November");
    expect(t).toContain("Where we are with your goal");
    expect(t).toContain("Coming up");
    expect(t).toContain("Two more service pages.");
    expect(t).toContain("A note from your team");
    expect(t).toContain("Thanks for sending the photos.");
    expect(t).toContain("Bright Agency, Dec 5, 2026");
    // The four headline boxes are gone (Jom, 2026-12-09): the questions sections replace them.
    expect(overview(published)).not.toContain("data-stat");
  });

  it("links See all work to the same month", () => {
    expect(overview(published)).toContain('href="?month=2026-11&amp;view=work"');
  });

  it("published view with empty headline and no work renders without a 0", () => {
    const h = overview(emptyPublished);
    const t = text(h);
    expect(t).toContain("Nov 1–30, 2026");
    expect(h).not.toContain("data-stat");
    expect(t).not.toMatch(/\b0\b/);
    expect(t).not.toContain("What we did");
    expect(t).not.toContain("What improved");
    expect(t).not.toContain("Coming up");
    expect(t).not.toContain("A note from your team");
    expect(t).not.toContain("No data for this month yet");
    expect(h).not.toContain("<h1");
  });

  it("never shows agency notes from the live path", () => {
    const t = text(overview({ ...published, notes: [{ body: "An old ClientReportNote", createdAt: "2026-12-01T00:00:00.000Z" }] }));
    expect(t).not.toContain("An old ClientReportNote");
  });
});

describe("published work view", () => {
  const work = (r: ClientReport) => text(renderToStaticMarkup(createElement(WorkView, { report: r, today: "2026-12-06" })));
  it("shows the same coming up and the signed note", () => {
    const t = work(published);
    expect(t).toContain("Work done");
    expect(t).toContain("Water heater guide");
    expect(t).toContain("Coming up");
    expect(t).toContain("What we're working on next");
    expect(t).toContain("Two more service pages.");
    expect(t).toContain("A note from your team");
    expect(t).toContain("Thanks for sending the photos.");
    expect(t).toContain("Bright Agency, Dec 5, 2026");
    expect(t).not.toContain("This week");
  });
  it("with nothing written shows no coming up and no note", () => {
    const t = work(emptyPublished);
    expect(t).not.toContain("Coming up");
    expect(t).not.toMatch(/notes? from your team/i);
    expect(t).not.toMatch(/\b0\b/);
  });
});

describe("header on a published report", () => {
  const header = (view: "overview" | "analytics" | "work", r: ClientReport = published) =>
    renderToStaticMarkup(createElement(ReportHeader, { report: r, view, linkFor: reportLink }));
  it("labels the picker with the month and marks published months", () => {
    const h = header("overview");
    expect(h).toMatch(/<summary[^>]*>November 2026/);
    expect(h.match(/data-published=""/g)).toHaveLength(2);
    expect(h).toMatch(/href="\?month=2026-09"[^>]*data-published=""/);
    expect(h).not.toMatch(/href="\?month=2026-10"[^>]*data-published/);
    expect(h).toContain('href="?month=now"');
  });
  it("Save as PDF keeps the chosen month", () => {
    expect(header("overview")).toContain('href="?month=2026-11&amp;view=all&amp;print=1"');
    const live: ClientReport = { ...published, published: null, month: "2026-12", live: { through: "2026-12-05", currentLabel: "Dec 1–5", priorLabel: "Nov 1–5", tiles: [], improved: [], failed: false } };
    expect(header("work", live)).toContain('href="?month=now&amp;view=all&amp;print=1"');
  });
  it("Analytics hides the month picker and its PDF opens the default report", () => {
    const h = header("analytics");
    expect(h).not.toContain("<details");
    expect(h).toContain('href="?view=all&amp;print=1"');
  });
});

describe("Save as PDF page", () => {
  it("prints the published overview and work", () => {
    const t = text(renderToStaticMarkup(createElement(ClientReportView, { report: published, view: "all", linkFor: reportLink, print: true })));
    expect(t).toContain("Calls rose with the new service pages.");
    expect(t).toContain("Water heater guide");
  });
});
