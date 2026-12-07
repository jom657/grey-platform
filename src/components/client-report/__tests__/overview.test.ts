/**
 * @jest-environment node
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { OverviewView } from "../OverviewView";
import { HeadlineStrip } from "../HeadlineStrip";
import { GoalProgress } from "../GoalProgress";
import { reportLink } from "../views";
import type { ClientReport, ReportGoals } from "@/lib/reports/client-report";

const items = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ day: `2026-12-0${i + 1}`, kind: "MANUAL" as const, text: `Task ${i + 1}`, url: null, ref: null }));

const base: ClientReport = {
  client: { name: "Smith Plumbing" },
  agency: { brandName: "Bright Agency", logoUrl: null, accent: "#0f6e6a" },
  month: "2026-11",
  months: [],
  hero: { beforeAfter: null, calls: null, third: null },
  kpis: [],
  topSearches: [],
  rankings: null,
  mapGrid: null,
  aiVisibility: null,
  notes: [],
  empty: false,
  analytics: { search: null, channels: null, profile: null, history: null },
  headline: [
    { key: "calls", label: "Calls", value: 31, prev: 25 },
    { key: "leads", label: "Leads", value: 18, prev: 22 },
    { key: "gscClicks", label: "Clicks from Google", value: 142, prev: 103 },
    { key: "sessions", label: "Website visits", value: 610, prev: 635 },
  ],
  verdict: "More people found you on Google in November.",
  analyticsVerdict: "",
  goals: null,
  workDone: { items: items(6), more: 6 },
  live: null,
  plan: null,
  comingUpTasks: [],
  liveFallback: null,
};
const live: ClientReport = {
  ...base,
  month: "2026-12",
  live: { through: "2026-12-07", currentLabel: "Dec 1–7", priorLabel: "Nov 1–7", tiles: [], improved: ["a", "b", "c", "d"], failed: false },
  plan: { body: "Two more pages", updatedAt: "2026-12-03T10:00:00.000Z" },
};
const goals: ReportGoals = {
  goal: "Be the first plumber in Mesa.",
  strategy: null,
  roadmap: { d90: null, m3to6: null, m7to9: null, m12: null },
  progress: { phase: 1, month: 5, monthOfPhase: 2, fill: 0.5 },
  startedOn: "2026-07-20",
};

const esc = (s: string) => s.replace(/&/g, "&amp;");
const html = (r: ClientReport) => renderToStaticMarkup(createElement(OverviewView, { report: r, linkFor: reportLink }));
const text = (h: string) => h.replace(/<[^>]*>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("overview", () => {
  it("verdict is an h1 in the serif face", () => {
    expect(html(live)).toMatch(/<h1 class="report-serif[^"]*">More people found you/);
  });

  it("period line: live, finished month, fallback", () => {
    expect(text(html(live))).toContain("Dec 1–7, compared with the same days in November");
    expect(text(html(base))).toContain("November 2026, compared with October");
    const fb = { ...base, liveFallback: { startsOn: "2026-12-04" } };
    expect(text(html(fb))).toContain("This month starts showing on Dec 4. Here is last month's report.");
    expect(text(html({ ...fb, liveFallback: { startsOn: null } }))).toContain("This month's numbers will show once your data arrives");
  });

  it("strip renders one stat per headline entry, none when empty", () => {
    const strip = (headline: ClientReport["headline"]) => renderToStaticMarkup(createElement(HeadlineStrip, { headline }));
    expect(strip(base.headline).match(/data-stat=/g)).toHaveLength(4);
    expect(strip(base.headline.slice(0, 2)).match(/data-stat=/g)).toHaveLength(2);
    expect(strip([])).toBe("");
    expect(html({ ...base, headline: [] })).not.toContain("data-stat");
  });

  it("counts read as more/fewer, the rest as percent; a decline is muted, a gain uses the accent", () => {
    const h = renderToStaticMarkup(createElement(HeadlineStrip, { headline: base.headline }));
    expect(h).toContain("6 more");
    expect(h).toContain("4 fewer");
    expect(h).toContain("Up 38%");
    expect(h).toContain("Down 4%");
    expect(h).toMatch(/text-\[color:var\(--report-accent\)\][^>]*>6 more/);
    expect(h).toMatch(/text-muted-foreground[^>]*>4 fewer/);
    expect(h).toMatch(/text-muted-foreground[^>]*>Down 4%/);
    expect(h).not.toMatch(/text-bad|text-red/);
  });

  it("no change figure when there is nothing to compare", () => {
    const h = renderToStaticMarkup(createElement(HeadlineStrip, { headline: [{ key: "calls", label: "Calls", value: 3, prev: null }] }));
    expect(h).toContain(">3<");
    expect(h).not.toContain("more");
  });

  it("what improved: live only, at most 3", () => {
    const t = text(html(live));
    expect(t).toContain("What improved");
    expect(html(live).match(/<li class="flex gap-2/g)).toHaveLength(3);
    expect(text(html(base))).not.toContain("What improved");
  });

  it("the two columns are used only when What improved and What we did are both there", () => {
    const liveR = { ...base, live: { through: "2026-12-07", currentLabel: "x", priorLabel: "y", tiles: [], improved: ["Search clicks up 18%"], failed: false } };
    const withWork = { ...liveR, workDone: { items: [{ day: "2026-12-02", kind: "MANUAL" as const, text: "Did a thing", url: null, ref: null }], more: 0 } };
    expect(html(withWork)).toContain("min-[760px]:grid-cols-2");
    expect(html({ ...withWork, workDone: { items: [], more: 0 } })).not.toContain("min-[760px]:grid-cols-2");
    expect(html({ ...withWork, live: { ...liveR.live, improved: [] } })).not.toContain("min-[760px]:grid-cols-2");
  });
  it("what we did: at most 4, total in the subtitle, link to the work view", () => {
    const h = html(live);
    expect(text(h)).toContain("12 things so far");
    expect(h.match(/Task \d/g)).toHaveLength(4);
    expect(h).toContain(`href="${esc(reportLink({ month: "now", view: "work" }))}"`);
    expect(text(h)).toContain("See all work");
    expect(text(html(base))).toContain("12 things in November");
    expect(html(base)).toContain(`href="${esc(reportLink({ month: "2026-11", view: "work" }))}"`);
  });

  it("fallback items are this month's: things so far", () => {
    const t = text(html({ ...base, liveFallback: { startsOn: "2026-12-04" } }));
    expect(t).toContain("12 things so far");
    expect(t).not.toContain("things in November");
  });

  it("stat numbers are not in the serif face", () => {
    expect(renderToStaticMarkup(createElement(HeadlineStrip, { headline: base.headline }))).not.toContain("report-serif");
  });

  it("goal progress hidden without a goal", () => {
    expect(text(html(base))).not.toContain("Where we are with your goal");
    expect(text(html({ ...base, goals: { ...goals, goal: null } }))).not.toContain("Where we are with your goal");
    expect(renderToStaticMarkup(createElement(GoalProgress, { goals: null, planHref: "?" }))).toBe("");
  });

  it("goal progress: goal, four phases, current label, bar widths, plan link", () => {
    const h = html({ ...base, goals });
    expect(h).toMatch(/report-serif[^>]*>Be the first plumber in Mesa\./);
    for (const l of ["First 90 days", "Months 3 to 6", "Months 7 to 9", "Month 12 and on"]) expect(text(h)).toContain(l);
    expect(text(h)).toContain("Months 3 to 6: month 2");
    expect(h.match(/style="width:(\d+)%"/g)).toEqual(['style="width:100%"', 'style="width:50%"', 'style="width:0%"', 'style="width:0%"']);
    expect(h).toContain(`href="${esc(reportLink({ month: "2026-11", view: "work" }))}"`);
    expect(text(h)).toContain("See the plan");
    expect(text(html({ ...base, goals: { ...goals, progress: { phase: 0, month: 2, monthOfPhase: 2, fill: 0.55 } } }))).toContain("First 90 days: month 2");
  });

  it("coming up: live and fallback only", () => {
    expect(text(html(live))).toContain("Coming up");
    expect(text(html({ ...base, plan: live.plan }))).not.toContain("Coming up");
    expect(text(html({ ...base, plan: live.plan, liveFallback: { startsOn: null } }))).toContain("Coming up");
    expect(text(html({ ...live, plan: null }))).not.toContain("Coming up");
  });

  it("latest note, signed with the agency and date", () => {
    const notes = [
      { body: "Older note", createdAt: "2026-11-02T10:00:00.000Z" },
      { body: "Newest note", createdAt: "2026-11-20T10:00:00.000Z" },
    ];
    const t = text(html({ ...base, notes }));
    expect(t).toContain("A note from your team");
    expect(t).toContain("Newest note");
    expect(t).not.toContain("Older note");
    expect(t).toContain("Bright Agency, Nov 20, 2026");
    expect(text(html(base))).not.toContain("A note from your team");
  });

  it("empty and failed reads say so instead of showing zeros", () => {
    expect(text(html({ ...base, empty: true, headline: [] }))).toContain("No data for this month yet");
    expect(text(html({ ...live, live: { ...live.live!, failed: true }, headline: [] }))).toContain("Couldn't load this month's numbers");
  });
});
