/**
 * @jest-environment node
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ClientReportView } from "../ClientReportView";
import { ReportHeader } from "../ReportHeader";
import { Delta } from "../Delta";
import { fmtMoney } from "../format";
import { reportLink } from "../views";
import type { ClientReport } from "@/lib/reports/client-report";

const BANNED = /magnet|reporting ceo|team\.marketing/i;

const base: ClientReport = {
  client: { name: "Smith Plumbing" },
  agency: { brandName: "Bright Agency", logoUrl: null, accent: "#0f6e6a" },
  month: "2026-12",
  months: ["2026-11", "2026-10"],
  hero: { beforeAfter: null, calls: null, third: null },
  kpis: [],
  topSearches: [],
  rankings: null,
  mapGrid: null,
  aiVisibility: null,
  notes: [],
  empty: false,
  analytics: { search: null, channels: null, profile: null, history: null },
  headline: [],
  verdict: "",
  analyticsVerdict: "",
  goals: null,
  workDone: { items: [], more: 0 },
  live: null,
  plan: null,
  liveFallback: null,
};

const live: ClientReport = {
  ...base,
  live: {
    through: "2026-12-07",
    currentLabel: "Dec 1–7",
    priorLabel: "Nov 1–7",
    tiles: [
      { key: "calls", label: "Calls", value: 9, prev: 8 },
      { key: "gscClicks", label: "Search clicks", value: 412, prev: 349 },
      { key: "sessions", label: "Website visits", value: 1020, prev: null, reason: "No earlier data yet" },
      { key: "cpl", label: "Cost per lead", value: 54, prev: 60, lowerIsBetter: true },
    ],
    improved: ["Search clicks up 18%"],
    failed: false,
  },
  workDone: {
    items: [
      {
        day: "2026-12-02",
        kind: "BLOG_POST",
        text: "Blog post: Signs your water heater is failing",
        url: "https://example.com/blog/water-heater",
        shares: [
          { channel: "Facebook", url: "https://facebook.com/p/1", refId: "s1" },
          { channel: "LinkedIn", url: null, refId: "s2" },
          { channel: "X (Twitter)", url: "https://x.com/p/3", refId: "s3", hidden: true },
        ],
        ref: { kind: "BLOG_POST", refId: "b1" },
      },
      { day: "2026-12-01", kind: "MANUAL", text: "Added a citation on Yelp", url: "javascript:alert(1)", ref: null },
    ],
    more: 3,
  },
  plan: { body: "Two more blog posts <b>x</b>", updatedAt: "2026-12-03T10:00:00.000Z" },
};

const html = (r: ClientReport) => renderToStaticMarkup(createElement(ClientReportView, { report: r, view: "all", linkFor: reportLink }));
const text = (h: string) => h.replace(/<[^>]*>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe("client report: this month", () => {
  it("live report shows the window, the tiles and Updated through", () => {
    const t = text(html(live));
    expect(t).toContain("Updated through Dec 7");
    expect(t).toContain("This month so far (Dec 1–7) vs the same days last month (Nov 1–7)");
    for (const label of ["Calls", "Search clicks", "Website visits"]) expect(t).toContain(label);
    expect(t).toContain("No earlier data yet");
    expect(t).toContain("$54");
  });

  it("lower is better: a fall shows in the good colour", () => {
    const h = html(live);
    const cpl = h.slice(h.indexOf("Cost per lead"));
    expect(cpl).toMatch(/text-good[^"]*">▼/);
  });

  it("what improved, what we did, coming up", () => {
    const t = text(html(live));
    expect(t).toContain("What improved");
    expect(t).toContain("Search clicks up 18%");
    expect(t).toContain("What we did");
    expect(t).toContain("Dec 2");
    expect(html(live).replace(/<[^>]*>/g, "")).toContain("Shared on Facebook, LinkedIn");
    expect(t).not.toContain("X (Twitter)"); // a hidden share never reaches the client
    expect(t).toContain("and 3 more");
    expect(t).toContain("Coming up");
    expect(t).toContain("Updated Dec 3");
  });

  it("a javascript: url renders as text, an https url as a safe new-tab link", () => {
    const h = html(live);
    expect(h).not.toContain("javascript:");
    expect(text(h)).toContain("Added a citation on Yelp");
    expect(h).toMatch(/<a [^>]*href="https:\/\/example\.com\/blog\/water-heater"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/);
    expect(h).toMatch(/<a [^>]*href="https:\/\/facebook\.com\/p\/1"[^>]*>Facebook<\/a>/);
    expect(h).not.toMatch(/>LinkedIn<\/a>/);
  });

  it("empty improved hides What improved; no items hides What we did; no plan hides Coming up", () => {
    const t = text(html({ ...live, live: { ...live.live!, improved: [] }, workDone: { items: [], more: 0 }, plan: null }));
    expect(t).not.toContain("What improved");
    expect(t).not.toContain("What we did");
    expect(t).not.toContain("Coming up");
  });

  it("plan text is escaped", () => {
    const h = html(live);
    expect(h).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(h).not.toContain("<b>x</b>");
  });

  it("failed tiles say so; empty tiles say no data, other parts still show", () => {
    expect(text(html({ ...live, live: { ...live.live!, tiles: [], failed: true } }))).toContain("Couldn't load this month's numbers");
    const t = text(html({ ...live, empty: true, live: { ...live.live!, tiles: live.live!.tiles.map((x) => ({ ...x, value: null, prev: null })) } }));
    expect(t).toContain("No data for this month yet");
    expect(t).toContain("What we did");
    expect(t).toContain("Coming up");
  });

  it("fallback shows the start date above last month's report", () => {
    const fb: ClientReport = { ...base, month: "2026-11", liveFallback: { startsOn: "2026-12-04" }, plan: live.plan, workDone: live.workDone };
    const t = text(html(fb));
    expect(t).toContain("This month starts showing on Dec 4");
    expect(t).toContain("Last month");
    expect(t).toContain("What we did");
    expect(text(html({ ...fb, liveFallback: { startsOn: null } }))).toContain("This month's numbers will show once your data arrives");
  });

  it("monthly report shows What we did and no Coming up", () => {
    const t = text(html({ ...base, month: "2026-11", workDone: live.workDone }));
    expect(t).toContain("What we did");
    expect(t).not.toContain("Updated through");
  });

  it("month picker: This month first, selected on a live report, links to now", () => {
    const h = renderToStaticMarkup(createElement(ReportHeader, { report: live, view: "overview", linkFor: reportLink }));
    const items = [...h.matchAll(/<a [^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map((m) => [m[1], m[2]]);
    expect(items[0]).toEqual(["?", "This month"]);
    expect(items[1]).toEqual(["?month=2026-11", "November 2026"]);
    expect(h).toMatch(/font-semibold[^"]*">This month<\/a>/);
    const past = renderToStaticMarkup(createElement(ReportHeader, { report: { ...base, month: "2026-11" }, view: "overview", linkFor: reportLink }));
    expect(past).not.toMatch(/font-semibold[^"]*">This month<\/a>/);
    expect(past).toMatch(/font-semibold[^"]*">November 2026<\/a>/);
  });

  it("rankings: a rolling window says the last 5 weeks; a monthly report names its month", () => {
    const rankings = { weeks: [{ top3: 1, top10: 1, top20: 0, rest: 0 }], top3: 1, top10: 2, gained: 1 };
    const t = text(html({ ...live, rankings: { ...rankings, period: "the last 5 weeks" } }));
    expect(t).toContain("1 gained in the last 5 weeks. Week by week, last 5 weeks.");
    expect(t).not.toContain("gained this month");
    expect(text(html({ ...base, month: "2026-11", rankings }))).toContain("1 gained this month. Week by week in November.");
  });

  it("no platform brand in any of the new markup", () => {
    expect(html(live)).not.toMatch(BANNED);
    expect(html({ ...base, month: "2026-11", liveFallback: { startsOn: "2026-12-04" }, plan: live.plan, workDone: live.workDone })).not.toMatch(BANNED);
  });
});

describe("Delta", () => {
  const d = (props: Parameters<typeof Delta>[0]) => renderToStaticMarkup(createElement(Delta, props));

  it("a change that rounds to 0% is No change in the neutral colour, no arrow", () => {
    const h = d({ value: 1001, prev: 1000, percent: true });
    expect(h).toContain("No change");
    expect(h).toContain("text-muted-foreground");
    expect(h).not.toMatch(/[▲▼]|text-good|text-bad/);
    expect(d({ value: 1001, prev: 1000, percent: true, vs: "2026-11" })).toContain("No change vs November");
  });

  it("an absolute change that rounds to 0 is No change too", () => {
    const h = d({ value: 54.3, prev: 54, format: fmtMoney });
    expect(h).toContain("No change");
    expect(h).not.toMatch(/[▲▼]|\$0/);
  });

  it("a real change keeps its arrow and colour", () => {
    expect(d({ value: 1100, prev: 1000, percent: true })).toMatch(/text-good[^"]*">▲ 10%/);
    expect(d({ value: 56, prev: 54, format: fmtMoney, lowerIsBetter: true })).toMatch(/text-bad[^"]*">▲ \$2/);
  });
});
