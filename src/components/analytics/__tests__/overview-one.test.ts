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
import type { Rankings } from "@/lib/reports/sections";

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

const RANKINGS: Rankings = {
  weeks: [0, 1, 2, 3].map(() => ({ top3: 2, top10: 5, top20: 3, rest: 10 })),
  top3: 17,
  top10: 42,
  secondPage: 23,
  before: { top3: 15, top10: 32, secondPage: 27 },
  tracked: 100,
  avgPosition: { now: 12.4, before: 14.2 },
  movedUp: [{ query: "emergency plumber", before: 14, now: 4 }],
  movedDown: [{ query: "sewer line repair", before: 6, now: 13 }],
  gained: 10,
};

it("keyword positions show the counts with their change, the bands and the movers", () => {
  const html = renderToStaticMarkup(React.createElement(KeywordRankingsCard, { data: RANKINGS }));
  expect(html).toContain("Keyword positions");
  expect(html).toContain(">17<");
  expect(html).toContain(">+2<"); // top 3: 15 → 17
  expect(html).toContain(">42<");
  expect(html).toContain(">12.4<");
  // One bar: top 3, 4 to 10, 11 to 20 and the rest of the 100.
  expect(html.match(/data-band=/g)).toHaveLength(4);
  expect(html).toContain('data-band="below" class="an-bar-x h-full" style="width:35%');
  expect(html).toContain('data-mover="emergency plumber"');
  expect(html).toContain('data-mover="sewer line repair"');
  expect(html).toContain("Moved up");
});

it("keyword positions say so when nothing moved", () => {
  const html = renderToStaticMarkup(React.createElement(KeywordRankingsCard, { data: { ...RANKINGS, movedUp: [], movedDown: [], avgPosition: null } }));
  expect(html).toContain("No search moved up a full position");
  expect(html).not.toContain("data-mover=");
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

describe("activity and search cards", () => {
  const REVIEWS = {
    total: 120,
    average: 4.75,
    inPeriod: 6,
    periodAverage: 4.5,
    awaiting: 2,
    awaitingRecent: [{ reviewer: "Dana P.", stars: 2, comment: "Late again", at: new Date().toISOString() }],
  };
  const WORK = { tasks: [{ id: "t1", title: "Fix the contact form", board: "Website", at: new Date().toISOString() }], taskCount: 4, blogPosts: [], photosPublished: 0, seoFixesDone: 3, reviewReplies: 1 };
  const activity = {
    reviews: REVIEWS,
    lsaAwaiting: [{ leadId: "L1", name: "Sam", message: "Can you come Tuesday?", at: new Date().toISOString() }],
    workDone: WORK,
    mapGridSetupHref: "/portal/clients/c1?tab=results",
  };
  const links = { lsa: true } as unknown as React.ComponentProps<typeof OneClientBody>["links"];

  it("rating, replies waiting, LSA messages, work done and the map grid nudge", () => {
    const html = body({ activity, links });
    expect(html).toContain("4.8");
    expect(html).toMatch(/From (<!-- -->)?120(<!-- -->)? reviews/);
    expect(html).toContain("Dana P.");
    expect(html).toContain("Can you come Tuesday?");
    expect(html).toContain("Fix the contact form");
    expect(html).toContain('href="/portal/clients/c1?tab=results"');
  });

  it("no LSA card when the client has no Local Services account", () => {
    expect(body({ activity, links: { lsa: false } as unknown as typeof links })).not.toContain("Local Services messages");
  });

  it("nothing from activity while it loads or on the client's report", () => {
    const html = body({ activity: null });
    expect(html).not.toContain("Google reviews");
    expect(html).not.toContain("Work done");
    expect(html).not.toContain("Set up a map grid");
  });

  it("close to page 1, top pages, channels and latest leads come from the detailed read", () => {
    const d = detailed(true) as unknown as Record<string, Record<string, unknown>>;
    d.gsc = {
      ...d.gsc,
      strikingKeywords: [{ query: "roof leak repair", page: "https://x.com/roofing/", clicks: 3, impressions: 900, ctr: 0, position: 8.2, positionPrior: 9 }],
      topPages: [{ page: "https://x.com/roofing/", clicks: 40, impressions: 900, ctr: 0, position: 5, clicksPrior: 30, impressionsPrior: 0, ctrPrior: 0, positionPrior: 0 }],
    };
    d.ga = { ...d.ga, sessionsByChannel: [{ channel: "Organic Search", sessions: 320 }] };
    d.ghlForms = { ...d.ghlForms, recent: [{ created_date: new Date().toISOString(), full_name: "Lee", form_type: "Quote", source: "Google", medium: null, page_url: null, page_visit_type: null }] };
    const html = body({ detailed: d as unknown as DetailedAnalytics });
    expect(html).toContain("roof leak repair");
    expect(html).toContain("/roofing/");
    expect(html).toContain("Organic Search");
    expect(html).toContain("Quote · Google");
  });
});

it("no work done card when nothing was finished", () => {
  const work = { tasks: [], taskCount: 0, blogPosts: [], photosPublished: 0, seoFixesDone: 0, reviewReplies: 0 };
  expect(body({ activity: { reviews: null, lsaAwaiting: null, workDone: work, mapGridSetupHref: null } })).not.toContain("Work done");
});

it("the client's report never shows the close to page 1 fix-it list", () => {
  const d = detailed(true) as unknown as Record<string, Record<string, unknown>>;
  d.gsc = { ...d.gsc, strikingKeywords: [{ query: "roof leak repair", page: "https://x.com/", clicks: 3, impressions: 900, ctr: 0, position: 8.2, positionPrior: 9 }] };
  expect(body({ detailed: d as unknown as DetailedAnalytics })).toContain("Close to page 1");
  expect(body({ detailed: d as unknown as DetailedAnalytics, clientFacing: true })).not.toContain("Close to page 1");
});
