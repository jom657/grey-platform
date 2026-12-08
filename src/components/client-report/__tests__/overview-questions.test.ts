/**
 * @jest-environment node
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CustomersSection, FoundSection, ValueSection } from "../OverviewQuestions";
import { OverviewView } from "../OverviewView";
import { reportLink } from "../views";
import { buildQuestions, type ReportQuestions } from "@/lib/reports/questions";
import type { ClientReport } from "@/lib/reports/client-report";
import type { MapGridView } from "@/lib/map-grids/types";

const text = (h: string) => h.replace(/<[^>]*>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const words = { compare: "vs October", lastYear: "Same month last year", newIn: "this month", since: "since the start of the month" };

const q: ReportQuestions = {
  customers: {
    leads: { value: 19, prev: 14, lastYear: 14 },
    byChannel: [
      { channel: "lsa", n: 6 },
      { channel: "google-ads", n: 9 },
      { channel: "facebook-ads", n: 4 },
    ],
    calls: { value: 11, prev: 13, lastYear: null },
    latest: [{ name: "Sam W.", at: "2026-11-28T14:14:00.000Z" }],
  },
  value: { byChannel: [{ channel: "lsa", costPerLead: 38.4, prev: 45 }, { channel: "google-ads", costPerLead: 52, prev: null }] },
  found: { pageOne: { value: 18, prev: 14 }, rating: { average: 4.82, total: 214, newInPeriod: 6 }, traffic: { searchClicks: { value: 1284, prev: 1100 }, visits: null } },
};

const base: ClientReport = {
  client: { name: "Smith Plumbing" },
  agency: { brandName: "Bright Agency", logoUrl: null, accent: "#0f6e6a" },
  month: "2026-11",
  months: [],
  hero: { beforeAfter: null, calls: null, third: null },
  kpis: [],
  topSearches: [],
  notes: [],
  empty: false,
  analytics: { search: null, channels: null, profile: null, history: null },
  headline: [{ key: "calls", label: "Calls", value: 31, prev: 25 }],
  verdict: "More calls in November.",
  analyticsVerdict: "",
  goals: null,
  workDone: { items: [{ day: "2026-11-03", kind: "MANUAL", text: "New page", url: null, ref: null }], more: 0 },
  live: null,
  plan: null,
  comingUpTasks: [],
  liveFallback: null,
  published: null,
  publishedMonths: [],
};

describe("CustomersSection", () => {
  it("shows leads, the breakdown, calls, last year and names", () => {
    const t = text(renderToStaticMarkup(createElement(CustomersSection, { q: q.customers!, words })));
    expect(t).toContain("Your customers");
    expect(t).toContain("19 leads");
    expect(t).toContain("+5 vs October");
    expect(t).toContain("Local Services 6");
    expect(t).toContain("Google Ads 9");
    expect(t).toContain("Facebook 4");
    expect(t).toContain("11 calls from your Google profile");
    expect(t).toContain("−2 vs October");
    expect(t).toContain("Same month last year: 14");
    expect(t).toContain("Sam W.");
    expect(t).toContain("Nov 28");
  });

  it("has no last-year line when it isn't covered, and says lead for one", () => {
    const c = { ...q.customers!, leads: { value: 1, prev: null, lastYear: null }, calls: null, latest: [] };
    const t = text(renderToStaticMarkup(createElement(CustomersSection, { q: c, words })));
    expect(t).toContain("1 lead");
    expect(t).not.toContain("1 leads");
    expect(t).not.toContain("last year");
    expect(t).not.toContain("from your Google profile");
  });
});

describe("ValueSection", () => {
  it("shows cost per lead per channel, whole dollars", () => {
    const t = text(renderToStaticMarkup(createElement(ValueSection, { q: q.value! })));
    expect(t).toContain("Worth it");
    expect(t).toContain("Cost per lead");
    expect(t).toContain("Local Services $38");
    expect(t).toContain("was $45");
    expect(t).toContain("Google Ads $52");
  });
});

describe("FoundSection", () => {
  it("shows page 1 searches, rating and the traffic parts it has", () => {
    const t = text(renderToStaticMarkup(createElement(FoundSection, { q: q.found, words })));
    expect(t).toContain("Found on Google");
    expect(t).toContain("18 searches on page 1");
    expect(t).toContain("+4");
    expect(t).toContain("4.8");
    expect(t).toContain("214 reviews");
    expect(t).toContain("+6 this month");
    expect(t).toContain("1,284 clicks from Google");
    expect(t).not.toContain("website visits");
  });

  it("renders nothing with no data and no map, and the map alone when that's all there is", () => {
    expect(renderToStaticMarkup(createElement(FoundSection, { q: null, words }))).toBe("");
    const latest = { ranAt: "2026-12-05T00:00:00.000Z", ranks: [1, 4, null, 2, 12, 3, 8, null, 21], avgRank: 6.8, top3: 3, solv: 0.33 };
    const grid = {
      gridId: "g1", label: "Main location", businessName: "Smith Plumbing", address: "Mesa, AZ", placeId: null, cid: null,
      centerLat: 33.4, centerLng: -111.8, gridSize: 3, radiusMiles: 3, keywords: ["plumber near me"], active: true,
      nextRunAt: null, running: false, lastError: null, canRunNow: false, runNowBlockedReason: null, costPerScanUsd: 0, points: [],
      keywordsView: [{ keyword: "plumber near me", latest, before: null }],
      competitors: null,
    } as MapGridView;
    const t = text(renderToStaticMarkup(createElement(FoundSection, { q: null, words, grids: [grid], mapHref: "?view=analytics&source=map" })));
    expect(t).toContain("Found on Google");
    expect(t).toContain("plumber near me");
    expect(t).not.toContain("searches on page 1");
  });
});

describe("OverviewView with questions", () => {
  const html = (r: ClientReport) => renderToStaticMarkup(createElement(OverviewView, { report: r, linkFor: reportLink }));

  it("renders the three sections instead of the headline boxes", () => {
    const h = html({ ...base, questions: q });
    const t = text(h);
    expect(h).not.toContain("data-stat");
    expect(t).toContain("Your customers");
    expect(t).toContain("Worth it");
    expect(t).toContain("Found on Google");
    expect(t).toContain("vs October");
    expect(t).toContain("What we did");
  });

  it("without questions shows none of them and no headline boxes", () => {
    const t = text(html({ ...base, questions: null }));
    expect(t).not.toContain("Your customers");
    expect(t).not.toContain("Found on Google");
    expect(t).toContain("What we did");
  });

  it("a published report compares with the period before", () => {
    const published = { summary: "", improved: [], comingUp: "", note: "", publishedAt: "2026-12-05T00:00:00.000Z", periodLabel: "Nov 1–30, 2026" };
    const t = text(html({ ...base, questions: q, published }));
    expect(t).toContain("vs the period before");
    expect(t).toContain("Same period last year: 14");
    expect(t).toContain("+6 this period");
  });

  it("never shows an email or phone number from a lead name", () => {
    const built = buildQuestions({
      channels: [{ channel: "lsa", results: 2, spend: 0, resultsPrior: 0, spendPrior: 0 }],
      channelsLastYear: null,
      gbpCalls: null,
      clicks: null,
      visits: null,
      covered: {},
      coveredLastYear: {},
      rows: { lsa: true },
      names: [
        { name: "sam@example.com", at: "2026-11-28T14:14:00.000Z" },
        { name: "Joe 5551234567", at: "2026-11-27T14:14:00.000Z" },
      ],
      rankings: null,
      reviews: null,
    });
    const h = html({ ...base, questions: built });
    expect(h).not.toContain("@");
    expect(text(h)).not.toMatch(/\d{7,}/);
  });
});
