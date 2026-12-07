/**
 * @jest-environment node
 */
// The Overview summary and the Map Tracker body: scanned grids only, client-safe, with the link to the tab.
jest.mock("@/components/analytics/LsaKpiPanel", () => ({ LsaKpiPanel: () => null }));
jest.mock("@/lib/analytics-store/db", () => ({ withReader: jest.fn(), withTenantRead: jest.fn() }));
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MapGridSummary } from "../MapGridSummary";
import { MapGridDetail } from "../MapGridDetail";
import { ClientAnalyticsBody } from "@/components/client-report/ClientAnalyticsBody";
import type { MapGridView } from "@/lib/map-grids/types";
import type { ClientLiveAnalytics } from "@/lib/reports/live-analytics";

const latest = { ranAt: "2026-12-05T00:00:00.000Z", ranks: [1, 4, null, 2, 12, 3, 8, null, 21], avgRank: 6.8, top3: 3, solv: 0.33 };
const before = { ...latest, ranAt: "2026-10-08T00:00:00.000Z", avgRank: 14.9, top3: 0 };
const grid = (over: Partial<MapGridView> = {}): MapGridView => ({
  gridId: "g1", label: "Main location", businessName: "Smith Plumbing", address: "Mesa, AZ", placeId: null, cid: null,
  centerLat: 33.4, centerLng: -111.8, gridSize: 3, radiusMiles: 3, keywords: ["plumber near me", "drain"], active: true,
  nextRunAt: null, running: false, lastError: null, canRunNow: false, runNowBlockedReason: null, costPerScanUsd: 0, points: [],
  keywordsView: [
    { keyword: "plumber near me", latest, before },
    { keyword: "drain", latest: null, before: null },
  ],
  competitors: null,
  ...over,
});
const html = (el: React.ReactElement) => renderToStaticMarkup(el);

describe("MapGridSummary", () => {
  it("lists each scanned keyword's average rank, top-3 points and change since the first scan, with the link", () => {
    const h = html(React.createElement(MapGridSummary, { grids: [grid()], more: { href: "?view=analytics&source=map" } }));
    expect(h).toContain("Map rankings");
    expect(h).toContain("plumber near me");
    expect(h).toContain("6.8");
    expect(h).toContain("3/9");
    expect(h).toContain("▲ 8.1");
    expect(h).not.toContain(">drain<"); // not scanned yet
    expect(h).toContain('href="?view=analytics&amp;source=map"');
    expect(h).toContain("See Map Tracker");
  });

  it("names each grid only when there are several", () => {
    expect(html(React.createElement(MapGridSummary, { grids: [grid()] }))).not.toContain("Main location");
    const two = html(React.createElement(MapGridSummary, { grids: [grid(), grid({ gridId: "g2", label: "Second shop" })] }));
    expect(two).toContain("Main location");
    expect(two).toContain("Second shop");
  });

  it("renders nothing without a scanned grid", () => {
    const unscanned = grid({ keywordsView: [{ keyword: "drain", latest: null, before: null }] });
    expect(html(React.createElement(MapGridSummary, { grids: [unscanned] }))).toBe("");
    expect(html(React.createElement(MapGridSummary, { grids: undefined }))).toBe("");
    expect(html(React.createElement(MapGridDetail, { grids: [] }))).toBe("");
  });
});

describe("the client's Map Tracker tab", () => {
  it("shows the heatmaps and never competitors", () => {
    const data = { mapGrids: [grid()] } as unknown as ClientLiveAnalytics;
    const h = html(React.createElement(ClientAnalyticsBody, { data, source: "map" }));
    expect(h).toContain("Map Tracker");
    expect(h).toContain("Latest map rank grid for plumber near me");
    expect(h).not.toMatch(/Who beats you|Rival|DataForSEO|SEO Utils/);
  });
});
