import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { ClientReportView } from "@/components/client-report/ClientReportView";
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
  mapGrid: {
    grids: [
      {
        gridId: "g1", label: "Downtown", businessName: "Smith Plumbing", address: "1 Main St", placeId: null, cid: null,
        centerLat: 30, centerLng: -97, gridSize: 3, radiusMiles: 3, keywords: ["plumber"], active: true, nextRunAt: null,
        running: false, lastError: null, canRunNow: false, runNowBlockedReason: null, costPerScanUsd: 0,
        points: [], competitors: null,
        keywordsView: [
          {
            keyword: "plumber",
            latest: { ranAt: "2026-11-15T00:00:00.000Z", ranks: [1, 2, 3, 4, null, 6, 7, 8, 9], avgRank: 6.1, top3: 3, solv: 33.3 },
            before: { ranAt: "2026-09-15T00:00:00.000Z", ranks: [5, 6, 7, 8, null, 9, 10, 11, 12], avgRank: 10.9, top3: 0, solv: 0 },
          },
        ],
      },
    ],
    links: [{ id: "l1", label: "Main street", url: null, keywordCount: 3, ranAt: "2026-11-20T00:00:00.000Z" }],
  },
  aiVisibility: { fetchedAt: "2026-11-20T00:00:00.000Z", engines: [{ engine: "Claude Haiku", mentioned: true }] },
  notes: [{ body: "Rankings improved.", createdAt: "2026-12-02T00:00:00.000Z" }],
  empty: false,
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
};

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const text = (h: string) => h.replace(/<[^>]*>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("client report shows no platform brand", () => {
  it("real report", () => {
    const h = html(createElement(ClientReportView, { report: real }));
    expect(h).not.toMatch(BANNED);
    expect(h).toContain("Prepared by Bright Agency");
    expect(h).toContain("--report-accent");
    expect(h).not.toMatch(/#F40300|#A80000/i);
  });
  it("map rankings: the platform grid heatmap first, read-only, then the location labels", () => {
    const t = text(html(createElement(ClientReportView, { report: real })));
    expect(t).not.toMatch(/SEO Utils|DataForSEO|Run now|Who beats you/i);
    expect(t.indexOf("Downtown")).toBeGreaterThan(-1);
    expect(t.indexOf("Downtown")).toBeLessThan(t.indexOf("Main street"));
  });
  it("no analytics, only a map grid: the grid shows instead of the empty state, KPIs read as dashes", () => {
    const onlyGrid: ClientReport = { ...empty, mapGrid: real.mapGrid, empty: false };
    const h = html(createElement(ClientReportView, { report: onlyGrid }));
    expect(h).not.toMatch(BANNED);
    expect(text(h)).toContain("Downtown");
    expect(h).not.toMatch(/text-center text-muted-foreground">No data for this month yet</);
    expect(text(h)).toContain("—");
  });
  it("a report with data but no rankings omits the rankings card", () => {
    const h = html(createElement(ClientReportView, { report: { ...real, rankings: null } }));
    expect(text(h)).not.toContain("Where you show up on Google");
    expect(text(html(createElement(ClientReportView, { report: real })))).toContain("Where you show up on Google");
  });
  it("empty report: says so and shows no standalone 0", () => {
    const h = html(createElement(ClientReportView, { report: empty }));
    expect(h).not.toMatch(BANNED);
    expect(text(h)).toContain("No data for this month yet");
    expect(text(h)).not.toMatch(/(^|\s)0(\s|$)/);
  });
  it("not active", () => {
    const h = html(createElement(NotActive));
    expect(h).not.toMatch(BANNED);
    expect(text(h)).toContain("This report link isn't active. Ask your agency for a new one.");
  });
});
