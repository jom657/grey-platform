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
const loadPortalStoreClients = jest.fn();
jest.mock("@/lib/portal/analytics", () => ({
  ...jest.requireActual("@/lib/portal/analytics"),
  loadPortalStoreClients: (...a: unknown[]) => loadPortalStoreClients(...a),
}));
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: {} }));
const hasTasks = jest.fn(async () => true);
jest.mock("@/lib/agency-tasks/feature", () => ({ agencyHasTasks: (...a: []) => hasTasks(...a) }));
const listHidden = jest.fn(async () => new Set(["TASK:t9"]));
jest.mock("@/lib/reports/work-items", () => ({ listHidden }));
const withTenantRead = jest.fn(async (_k: number, fn: (q: unknown) => unknown) => fn({}));
jest.mock("@/lib/analytics-store/db", () => ({ withReader: jest.fn(), withTenantRead: (...a: [number, (q: unknown) => unknown]) => withTenantRead(...a) }));
const readTrends = jest.fn();
jest.mock("@/lib/analytics-store/read", () => ({
  ...jest.requireActual("@/lib/analytics-store/read"),
  readTrends: (...a: unknown[]) => readTrends(...a),
}));
jest.mock("@/lib/analytics/window", () => ({
  ...jest.requireActual("@/lib/analytics/window"),
  resolveWindow: () => ({ days: 30, currentStart: "2026-10-30", currentEnd: "2026-11-29", priorStart: "2026-09-30", priorEnd: "2026-10-30" }),
}));
const storeClient = (kinds: string[]) => ({
  id: "c1", clientKey: 1, agencyId: "B", agencyKey: 2, businessName: "C1", website: null, status: "ACTIVE", lsaCustomerIds: [],
  sources: kinds.map((kind, i) => ({ sourceId: 100 + i, kind, externalId: `x${i}`, label: null })),
});
const approvedHighlights = jest.fn(async () => []);
const agencyBrandName = jest.fn(async () => "Acme SEO");
jest.mock("@/lib/platform/report-data", () => ({ approvedHighlights, agencyBrandName }));
const getAgencyAnalytics = jest.fn(async () => ({ analyticsKey: 2, enabled: true }));
jest.mock("@/lib/platform/agency-info", () => ({ getAgencyAnalytics: (...a: unknown[]) => getAgencyAnalytics(...(a as [])) }));

import { getPortalReport } from "@/lib/portal/reports";
import { sanitizeHouseName } from "@/lib/platform/report-text";

beforeEach(() => jest.clearAllMocks());

it("returns null for another agency's client", async () => {
  clientFindFirst.mockResolvedValue(null);
  await expect(getPortalReport("B", "clientOfA", "month")).resolves.toBeNull();
  expect(workDone).not.toHaveBeenCalled();
  expect(loadPortalStoreClients).not.toHaveBeenCalled();
  expect(readTrends).not.toHaveBeenCalled();
});

it("reports work for the agency's own client", async () => {
  clientFindFirst.mockResolvedValue({ id: "c1", project: { id: "p1", magnetClientId: null } });
  const r = await getPortalReport("B", "c1", "month");
  expect(listHidden).toHaveBeenCalledWith("B", "c1");
  expect(workDone).toHaveBeenCalledWith("p1", "c1", expect.any(Date), expect.any(Date), { agencyBoardOnly: true, hidden: new Set(["TASK:t9"]), skipTasks: false });
  expect(r!.work).toMatchObject({ taskCount: 3, reviewReplies: 4, gbpPosts: 2 });
});

it("skips tasks when the agency doesn't have the Tasks feature", async () => {
  clientFindFirst.mockResolvedValue({ id: "c1", project: { id: "p1", magnetClientId: null } });
  hasTasks.mockResolvedValueOnce(false);
  await getPortalReport("B", "c1", "month");
  expect(workDone).toHaveBeenCalledWith("p1", "c1", expect.any(Date), expect.any(Date), expect.objectContaining({ skipTasks: true }));
});

it("says performance isn't connected without analytics (feature off) or without sources", async () => {
  clientFindFirst.mockResolvedValue({ id: "c1", project: { id: "p1", magnetClientId: null } });
  loadPortalStoreClients.mockResolvedValueOnce(null);
  const r = await getPortalReport("B", "c1", "month");
  expect(r!.performance).toEqual({ state: "not_connected" });
  loadPortalStoreClients.mockResolvedValueOnce([storeClient([])]);
  const r2 = await getPortalReport("B", "c1", "month");
  expect(r2!.performance).toEqual({ state: "not_connected" });
  expect(readTrends).not.toHaveBeenCalled();
  expect(approvedHighlights).not.toHaveBeenCalled();
});

it("shows only metrics from connected sources, read on the tenant login", async () => {
  clientFindFirst.mockResolvedValue({ id: "c1", project: { id: "p1", magnetClientId: 7 } });
  loadPortalStoreClients.mockResolvedValue([storeClient(["GOOGLE_GSC", "GHL"])]);
  const series = (a: number, b: number) => [a, b];
  readTrends.mockResolvedValue({
    series: { leads: series(1, 2), calls: series(1, 2), profileActions: series(1, 2), profileViews: series(1, 2), gscClicks: series(10, 20), gscImpressions: series(100, 150), position: series(12, 9), sessions: series(1, 2), spend: series(1, 2) },
    gscDataThrough: "2026-11-27",
    gbpDataThrough: null,
  });
  const mode = process.env.OUTBOUND_MODE;
  process.env.OUTBOUND_MODE = "off";
  const r = await getPortalReport("B", "c1", "month").finally(() => {
    process.env.OUTBOUND_MODE = mode;
  });
  expect(loadPortalStoreClients).toHaveBeenCalledWith("B", { clientId: "c1" });
  expect(withTenantRead).toHaveBeenCalledWith(2, expect.any(Function));
  expect(r!.performance.state).toBe("ready");
  const metrics = (r!.performance as { metrics: { key: string; current: number | null; deltaPct: number | null }[] }).metrics;
  // HighLevel (leads from forms, calls) isn't fetched before go-live: not shown.
  expect(metrics.map((m) => m.key)).toEqual(["gscClicks", "position", "gscImpressions"]);
  expect(metrics[0]).toMatchObject({ current: 20, deltaPct: 100 });
  expect(approvedHighlights).toHaveBeenCalledWith(7, "Acme SEO");
});

it("scrubs the house name from task and blog titles shown to the agency", async () => {
  clientFindFirst.mockResolvedValue({ id: "c1", project: { id: "p1", magnetClientId: null } });
  workDone.mockResolvedValueOnce({
    tasks: [{ id: "t1", title: "Add to Magnet GBP login", board: "B", at: "2026-11-20T00:00:00Z" }],
    taskCount: 1,
    blogPosts: [{ title: "MagnetOS tips", url: null, at: "2026-11-20T00:00:00Z" }],
    photosPublished: 0,
    seoFixesDone: 0,
    reviewReplies: 0,
  } as never);
  const r = await getPortalReport("B", "c1", "month");
  expect(JSON.stringify(r)).not.toMatch(/Magnet/);
  expect(r!.work.tasks[0].title).toBe("Add to Acme SEO GBP login");
});

it("replaces the house agency's name in highlight text", () => {
  expect(sanitizeHouseName("Magnet Marketing grew traffic; MagnetOS shows it.", "Acme SEO")).toBe("Acme SEO grew traffic; Acme SEO shows it.");
  expect(sanitizeHouseName("A magnetic month.", "Acme SEO")).toBe("A magnetic month.");
  expect(sanitizeHouseName("Ask MagBot or Magnet, or mail access@magnetmarketingseo.com", "Acme SEO")).toBe("Ask Acme SEO or Acme SEO, or mail Acme SEO");
});

it("HighLevel / CallRail clients in live mode: no calls or leads metric (never 0)", async () => {
  clientFindFirst.mockResolvedValue({ id: "c1", project: { id: "p1", magnetClientId: null } });
  loadPortalStoreClients.mockResolvedValue([storeClient(["CALLRAIL", "GHL", "GOOGLE_GA"])]);
  readTrends.mockResolvedValue({
    series: { leads: [0, 0], calls: [0, 0], profileActions: [0, 0], profileViews: [0, 0], gscClicks: [0, 0], gscImpressions: [0, 0], position: [null, null], sessions: [5, 7], spend: [0, 0] },
    gscDataThrough: null,
    gbpDataThrough: null,
  });
  const mode = process.env.OUTBOUND_MODE;
  process.env.OUTBOUND_MODE = "live";
  const r = await getPortalReport("B", "c1", "month").finally(() => {
    process.env.OUTBOUND_MODE = mode;
  });
  const keys = (r!.performance as { metrics: { key: string }[] }).metrics.map((m) => m.key);
  expect(keys).toEqual(["sessions"]);
  // Trends never read HighLevel or CallRail.
  const trendClient = (readTrends.mock.calls[0] as unknown[])[1] as { sources: { kind: string }[] };
  expect(trendClient.sources.map((s) => s.kind)).toEqual(["GOOGLE_GA"]);
});

it("a store failure keeps the report, with performance unavailable", async () => {
  const spy = jest.spyOn(console, "error").mockImplementation(() => {});
  clientFindFirst.mockResolvedValue({ id: "c1", project: { id: "p1", magnetClientId: null } });
  loadPortalStoreClients.mockResolvedValue([storeClient(["GOOGLE_GSC"])]);
  withTenantRead.mockRejectedValueOnce(new Error("connect ECONNREFUSED"));
  const r = await getPortalReport("B", "c1", "month");
  expect(r!.performance).toEqual({ state: "unavailable" });
  expect(r!.work.taskCount).toBe(3);
  spy.mockRestore();
});

it("highlights follow tool:analytics", async () => {
  clientFindFirst.mockResolvedValue({ id: "c1", project: { id: "p1", magnetClientId: 7 } });
  loadPortalStoreClients.mockResolvedValue(null);
  getAgencyAnalytics.mockResolvedValueOnce({ analyticsKey: 2, enabled: false });
  const r = await getPortalReport("B", "c1", "month");
  expect(approvedHighlights).not.toHaveBeenCalled();
  expect(r!.highlights).toEqual([]);
});
