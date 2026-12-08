import { periodLabel, publishedToReport } from "@/lib/reports/monthly/to-report";
import type { ClientReport } from "@/lib/reports/report-core";
import type { ReportContentV1 } from "@/lib/reports/monthly/content";

const base: ClientReport = {
  client: { name: "Smith Plumbing" },
  agency: { brandName: "Bright Agency", logoUrl: null, accent: "#0f6e6a" },
  month: "2026-11",
  months: ["2026-11", "2026-10"],
  hero: { beforeAfter: null, calls: null, third: null },
  kpis: [],
  topSearches: [],
  notes: [{ body: "An old note", createdAt: "2026-11-20T00:00:00.000Z" }],
  empty: true,
  analytics: { search: null, channels: null, profile: null, history: null },
  headline: [],
  verdict: "",
  analyticsVerdict: "",
  goals: null,
  workDone: { items: [], more: 0 },
  live: { through: "2026-12-03", currentLabel: "Dec 1–3", priorLabel: "Nov 1–3", tiles: [], improved: [], failed: false },
  comingUpTasks: [{ id: "t1", title: "Live task", dueDate: "2026-12-10T00:00:00.000Z" }],
  plan: { body: "Live plan", updatedAt: "2026-12-01T00:00:00.000Z" },
  liveFallback: { startsOn: null },
  published: null,
  publishedMonths: ["2026-11"],
};

const content: ReportContentV1 = {
  v: 1,
  headline: [
    { key: "calls", label: "Calls", value: 31, prev: 25, shown: true },
    { key: "gscClicks", label: "Clicks from Google", value: 142, prev: 103, shown: false },
    { key: "sessions", label: "Website visits", value: 610, prev: null, shown: true },
  ],
  verdict: "More calls in November.",
  summary: "A good month.",
  improved: ["Calls went up"],
  work: [
    { kind: "BLOG_POST", title: "Older post", url: "https://example.com/a", doneOn: "2026-11-03", hidden: false },
    { kind: "GBP_POST", title: "Hidden post", url: null, doneOn: "2026-11-10", hidden: true },
    { kind: "MANUAL", title: "Added a citation", url: null, doneOn: "2026-11-20", hidden: false },
  ],
  comingUp: "Two more pages.",
  note: "Thanks for the photos.",
  goals: {
    goal: "Be the first plumber in Mesa.",
    strategy: null,
    roadmap: { d90: null, m3to6: null, m7to9: null, m12: null },
    progress: { phase: 1, month: 5, monthOfPhase: 2, fill: 0.5 },
    startedOn: "2026-07-20",
  },
};

const row = { content, publishedAt: new Date("2026-12-05T15:00:00Z"), periodStart: "2026-11-01", periodEnd: "2026-11-30" };

describe("publishedToReport", () => {
  it("hides headline items with shown false and hidden work", () => {
    const r = publishedToReport(base, row);
    expect(r.headline).toEqual([
      { key: "calls", label: "Calls", value: 31, prev: 25 },
      { key: "sessions", label: "Website visits", value: 610, prev: null },
    ]);
    expect(r.workDone.items.map((i) => i.text)).toEqual(["Added a citation", "Older post"]);
    expect(r.workDone.items[1]).toMatchObject({ day: "2026-11-03", kind: "BLOG_POST", url: "https://example.com/a", ref: null });
    expect(r.workDone.more).toBe(0);
  });

  it("sets verdict, goals and published; clears live, fallback, plan and notes", () => {
    const r = publishedToReport(base, row);
    expect(r.verdict).toBe("More calls in November.");
    expect(r.goals).toEqual(content.goals);
    expect(r.published).toEqual({
      summary: "A good month.",
      improved: ["Calls went up"],
      comingUp: "Two more pages.",
      note: "Thanks for the photos.",
      publishedAt: "2026-12-05T15:00:00.000Z",
      periodLabel: "Nov 1–30, 2026",
    });
    expect(r.live).toBeNull();
    expect(r.liveFallback).toBeNull();
    expect(r.plan).toBeNull();
    expect(r.comingUpTasks).toEqual([]);
    expect(r.notes).toEqual([]);
    expect(r.empty).toBe(false);
    expect(r.month).toBe("2026-11");
    expect(r.publishedMonths).toEqual(["2026-11"]);
  });

  it("takes a draft row's string or null publishedAt", () => {
    expect(publishedToReport(base, { ...row, publishedAt: "2026-12-06T00:00:00.000Z" }).published?.publishedAt).toBe("2026-12-06T00:00:00.000Z");
    expect(publishedToReport(base, { ...row, publishedAt: null }).published?.publishedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("sets the month from a row that has one", () => {
    expect(publishedToReport(base, { ...row, month: "2026-10" }).month).toBe("2026-10");
  });
});

describe("periodLabel", () => {
  it("names the days and the year", () => {
    expect(periodLabel("2026-11-01", "2026-11-30")).toBe("Nov 1–30, 2026");
    expect(periodLabel("2026-10-15", "2026-11-14")).toBe("Oct 15–Nov 14, 2026");
    expect(periodLabel("2026-12-15", "2027-01-14")).toBe("Dec 15, 2026–Jan 14, 2027");
  });
});

describe("publishedToReport questions", () => {
  const questions: NonNullable<ReportContentV1["questions"]> = {
    customers: { leads: { value: 19, prev: 14, lastYear: null }, byChannel: [{ channel: "lsa", n: 6 }], calls: { value: 11, prev: 9, lastYear: null }, latest: [] },
    value: null,
    found: { pageOne: null, rating: null, traffic: { searchClicks: { value: 142, prev: 103 }, visits: { value: 610, prev: null } } },
  };
  const row = (c: ReportContentV1) => ({ content: c, publishedAt: "2026-12-05T00:00:00.000Z", periodStart: "2026-11-01", periodEnd: "2026-11-30" });

  it("copies the frozen questions, hiding the lines of unticked headline items", () => {
    const r = publishedToReport(base, row({ ...content, questions }));
    // gscClicks is unticked in `content`: its traffic line goes, visits stay.
    expect(r.questions!.found!.traffic).toEqual({ searchClicks: null, visits: { value: 610, prev: null } });
    expect(r.questions!.customers!.calls).toEqual({ value: 11, prev: 9, lastYear: null });
  });

  it("hides leads and their breakdown when Leads is unticked", () => {
    const c = { ...content, headline: [...content.headline, { key: "leads" as const, label: "Leads", value: 19, prev: 14, shown: false }], questions };
    const r = publishedToReport(base, row(c));
    expect(r.questions!.customers!.leads).toBeNull();
    expect(r.questions!.customers!.byChannel).toEqual([]);
  });

  it("an older report without questions has none", () => {
    expect(publishedToReport(base, row(content)).questions).toBeNull();
  });
});
