/**
 * @jest-environment node
 */
// One-client overview: Before vs after, Keyword rankings, leads bars, profile actions.
jest.mock("@/actions/analytics", () => ({ getClientHighlights: jest.fn() }));

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { OneClientBody, OverviewOneClient } from "@/components/analytics/overview/OverviewOneClient";
import { BeforeAfterCard } from "@/components/analytics/overview/BeforeAfterCard";
import { KeywordRankingsCard } from "@/components/analytics/overview/KeywordRankingsCard";
import { pickForClient } from "@/components/analytics/overview/use-highlights";
import type { OverviewKpis } from "@/lib/analytics/types";
import type { DetailedAnalytics } from "@/lib/analytics/detailed-types";

const n = (current: number, prior = 0) => ({ current, prior, deltaPct: null });
const KPIS: OverviewKpis = {
  spend: { ...n(0), fb: 0, google: 0, lsa: 0 },
  leads: { ...n(47, 36), ghlForms: 47, lsa: 0 },
  calls: { ...n(0), available: false },
  sessions: n(5200, 4800),
  gscClicks: n(1284, 1100),
  gscImpressions: n(40200, 38000),
  gbpActions: { ...n(0), hasData: false },
  leadsByDay: [],
};
const totals = (calls: number) => ({ views: 0, viewsSearch: 0, viewsMaps: 0, viewsMobile: 0, viewsDesktop: 0, calls, websiteClicks: 4, directions: 6 });
const detailed = (gbpConnected: boolean) =>
  ({
    gsc: { daily: [], dailyPriorClicks: [], topQueries: [] },
    gbp: { connected: gbpConnected, hasData: gbpConnected, summary: { current: totals(12), prior: totals(9) }, daily: [] },
    fbAds: { daily: [] },
    googleAds: { daily: [] },
    ghlForms: { daily: [] },
    lsa: { daily: [] },
    ghlCalls: { daily: [] },
    ga: { keyMetricsDaily: [] },
  }) as unknown as DetailedAnalytics;

const body = (over: Partial<React.ComponentProps<typeof OneClientBody>> = {}) =>
  renderToStaticMarkup(
    React.createElement(OneClientBody, { kpis: KPIS, detailed: detailed(true), windowLabel: "Last 30 days", highlights: null, ...over })
  );

it("no before/after card without data", () => {
  expect(body({ highlights: { beforeAfter: null, rankings: null } })).not.toContain("Before vs after");
});

it("before/after shows months and values", () => {
  const html = renderToStaticMarkup(
    React.createElement(BeforeAfterCard, { data: { fromMonth: "2026-06", from: 410, toMonth: "2026-11", to: 1284 } })
  );
  expect(html).toContain("410");
  expect(html).toContain("1,284");
  expect(html).toContain("June");
  expect(html).toContain("November");
});

it("keyword rankings show top 3 and top 10", () => {
  const weeks = [0, 1, 2, 3].map(() => ({ top3: 2, top10: 5, top20: 3, rest: 10 }));
  const html = renderToStaticMarkup(React.createElement(KeywordRankingsCard, { data: { weeks, top3: 17, top10: 42, gained: 0 } }));
  expect(html).toContain(">17<");
  expect(html).toContain(">42<");
  // Positions 1 to 20 only: 3 buckets a week; below 20 is a count, not a bar.
  expect(html.match(/data-bucket=/g)).toHaveLength(12);
  expect(html).not.toContain('data-bucket="rest"');
  expect(html).toContain(">10<"); // each week's searches in the top 20
  expect(html).toContain("Below 20 or not shown last week: 10 of 20 tracked");
  expect(html).toContain("Last week");
});

it("profile actions table hidden when the profile isn't connected", () => {
  expect(body()).toContain("Business Profile actions");
  expect(body({ detailed: detailed(false) })).not.toContain("Business Profile actions");
});

it("leads bars scale to the larger period", () => {
  const html = body();
  expect(html).toContain('data-period="current" style="width:100%"');
  expect(html).toContain('data-period="prior" style="width:77%"');
});

it("pickForClient guards against a stale client", () => {
  const R = { beforeAfter: null, rankings: null };
  expect(pickForClient({ forId: "a", result: R }, "b")).toBeNull();
  expect(pickForClient({ forId: "a", result: R }, "a")).toBe(R);
});

it("the overview takes highlights from its parent, so a tab switch doesn't refetch", () => {
  const html = renderToStaticMarkup(
    React.createElement(OverviewOneClient, {
      kpis: KPIS,
      detailed: detailed(true),
      windowLabel: "Last 30 days",
      highlights: { beforeAfter: { fromMonth: "2026-06", from: 410, toMonth: "2026-11", to: 1284 }, rankings: null },
    })
  );
  expect(html).toContain("Before vs after");
});


describe("ad spend donut with LSA", () => {
  const withSpend = (spend: OverviewKpis["spend"]) => ({ ...KPIS, spend });
  it("renders a Local Services Ads slice next to Google and Facebook", () => {
    const html = body({ kpis: withSpend({ ...n(1700), fb: 500, google: 1000, lsa: 200 }) });
    expect(html).toContain("Local Services Ads");
    expect(html).toContain("Google Ads");
    expect(html).toContain("Facebook Ads");
  });
  it("an LSA-only client shows the donut, not 'No ad spend'", () => {
    const html = body({ kpis: withSpend({ ...n(200), fb: 0, google: 0, lsa: 200 }) });
    expect(html).toContain("Local Services Ads");
    expect(html).not.toContain("No ad spend in this period");
  });
});


it("while the period's data is loading, charts say so instead of No data", () => {
  const html = body({ detailed: null, loading: true });
  expect(html).toContain("Loading…");
  expect(html).not.toContain("No data.");
  expect(html).not.toContain("No data in this period");
});

it("Before vs after and keyword rankings show a loading card until they arrive, then nothing when there are none", () => {
  expect(body({ highlights: null })).toContain("Before vs after and keyword rankings");
  expect(body({ highlights: { beforeAfter: null, rankings: null } })).not.toContain("Before vs after and keyword rankings");

});
