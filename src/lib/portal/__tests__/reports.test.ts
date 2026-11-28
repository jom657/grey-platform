// Portal reports: ownership first, work for every client, performance only
// from connected sources, highlights only when approved and never naming the
// house agency.
const clientFindFirst = jest.fn();
const gbpPostCount = jest.fn(async () => 2);
jest.mock("@/lib/tenant/db", () => ({
  tenantDb: jest.fn(() => ({ clientAccount: { findFirst: clientFindFirst }, gbpPost: { count: gbpPostCount } })),
}));
const workDone = jest.fn(async () => ({ tasks: [], taskCount: 3, blogPosts: [], photosPublished: 1, seoFixesDone: 0, reviewReplies: 4 }));
const reviewSummary = jest.fn(async () => null);
jest.mock("@/lib/project-analytics/activity", () => ({ workDone, reviewSummary }));
const isMagnetConfigured = jest.fn(() => true);
const getMagnetClient = jest.fn();
const computeClientTrends = jest.fn();
jest.mock("@/lib/magnet/db", () => ({ isMagnetConfigured }));
jest.mock("@/lib/magnet/queries", () => ({
  getMagnetClient,
  resolveWindow: () => ({ days: 30, currentStart: "2026-10-30", currentEnd: "2026-11-29", priorStart: "2026-09-30", priorEnd: "2026-10-30" }),
}));
jest.mock("@/lib/magnet/trend-queries", () => ({ computeClientTrends }));
jest.mock("@/lib/magnet/gbp-queries", () => ({ gbpLocationIdsOf: (c: { gbp?: string }) => (c.gbp ? [c.gbp] : []) }));
const approvedHighlights = jest.fn(async () => []);
const agencyBrandName = jest.fn(async () => "Acme SEO");
jest.mock("@/lib/platform/report-data", () => ({ approvedHighlights, agencyBrandName }));

import { getPortalReport } from "@/lib/portal/reports";
import { sanitizeHouseName } from "@/lib/platform/report-text";

beforeEach(() => jest.clearAllMocks());

it("returns null for another agency's client", async () => {
  clientFindFirst.mockResolvedValue(null);
  await expect(getPortalReport("B", "clientOfA", "month")).resolves.toBeNull();
  expect(workDone).not.toHaveBeenCalled();
  expect(getMagnetClient).not.toHaveBeenCalled();
});

it("reports work for the agency's own client", async () => {
  clientFindFirst.mockResolvedValue({ id: "c1", project: { id: "p1", magnetClientId: null } });
  const r = await getPortalReport("B", "c1", "month");
  expect(workDone).toHaveBeenCalledWith("p1", "c1", expect.any(Date), expect.any(Date));
  expect(r!.work).toMatchObject({ taskCount: 3, reviewReplies: 4, gbpPosts: 2 });
});

it("says performance isn't connected without an analytics link", async () => {
  clientFindFirst.mockResolvedValue({ id: "c1", project: { id: "p1", magnetClientId: null } });
  const r = await getPortalReport("B", "c1", "month");
  expect(r!.performance).toEqual({ state: "not_connected" });
  expect(approvedHighlights).not.toHaveBeenCalled();
});

it("shows only metrics from connected sources", async () => {
  clientFindFirst.mockResolvedValue({ id: "c1", project: { id: "p1", magnetClientId: 7 } });
  getMagnetClient.mockResolvedValue({ id: 7, website: "https://x.test", gbp: null, ghl_location_id: null, lsa_customer_id: null, ga_id: null, fb_account_id: null, google_ads_id: null });
  const series = (a: number, b: number) => [a, b];
  computeClientTrends.mockResolvedValue({
    series: { leads: series(1, 2), calls: series(1, 2), profileActions: series(1, 2), profileViews: series(1, 2), gscClicks: series(10, 20), gscImpressions: series(100, 150), position: series(12, 9), sessions: series(1, 2), spend: series(1, 2) },
    gscDataThrough: "2026-11-27",
    gbpDataThrough: null,
  });
  const r = await getPortalReport("B", "c1", "month");
  expect(r!.performance.state).toBe("ready");
  const keys = (r!.performance as { metrics: { key: string }[] }).metrics.map((m) => m.key);
  expect(keys).toEqual(["gscClicks", "position", "gscImpressions"]);
  expect(approvedHighlights).toHaveBeenCalledWith(7, "Acme SEO");
});

it("replaces the house agency's name in highlight text", () => {
  expect(sanitizeHouseName("Magnet Marketing grew traffic; MagnetOS shows it.", "Acme SEO")).toBe("Acme SEO grew traffic; Acme SEO shows it.");
  expect(sanitizeHouseName("A magnetic month.", "Acme SEO")).toBe("A magnetic month.");
});
