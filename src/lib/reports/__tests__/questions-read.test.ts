// readReportQuestions with mocked store readers and tenantDb: tenant login only, no HighLevel,
// hidden (never 0) when a source is behind or has nothing stored, and each part failing on its own.
process.env.ANALYTICS_TENANT_URL = "postgres://unused";

const mockAccess = jest.fn<{ kind: string }, unknown[]>(() => ({ kind: "tenant" }));
const mockWithStore = jest.fn(async (_access: unknown, fn: (q: unknown) => unknown) => fn({}));
const mockLoaded = jest.fn();
const mockTotals = jest.fn();
const mockCoverage = jest.fn();
const mockChannels = jest.fn();
const mockNames = jest.fn();
const mockWeekly = jest.fn();
const mockReviews = jest.fn();
const mockTenantDb = jest.fn((agencyId: string) => ({ gbpReviewRecord: { findMany: (args: unknown) => mockReviews(agencyId, args) } }));

jest.mock("@/lib/analytics-store/db", () => ({ withReader: jest.fn(), withTenantRead: jest.fn() }));
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: {} }));
jest.mock("@/lib/tenant/db", () => ({ tenantDb: (id: string) => mockTenantDb(id) }));
jest.mock("@/lib/analytics-store/read", () => ({
  ...jest.requireActual("@/lib/analytics-store/read"),
  storeAccessFor: (...a: unknown[]) => mockAccess(...a),
  withStore: (access: unknown, fn: (q: unknown) => unknown) => mockWithStore(access, fn),
  readLoadedThrough: (...a: unknown[]) => mockLoaded(...a),
  readQuestionTotals: (...a: unknown[]) => mockTotals(...a),
  readCoverage: (...a: unknown[]) => mockCoverage(...a),
  readChannelTotals: (...a: unknown[]) => mockChannels(...a),
  readLsaLeadNames: (...a: unknown[]) => mockNames(...a),
  readWeeklyQueryPositions: (...a: unknown[]) => mockWeekly(...a),
}));

import { readReportQuestions } from "@/lib/reports/questions";
import type { ReportContext } from "@/lib/reports/report-core";
import type { StoreClient } from "@/lib/analytics-store/read";
import type { WindowRange } from "@/lib/analytics/types";

const NOV: WindowRange = { currentStart: "2026-11-01", currentEnd: "2026-12-01", priorStart: "2026-10-02", priorEnd: "2026-11-01", days: 30 };
const store: StoreClient = {
  id: "c1",
  clientKey: 7,
  agencyId: "A",
  agencyKey: 1,
  businessName: "Smith Plumbing",
  website: null,
  status: "ACTIVE",
  lsaCustomerIds: ["5"],
  sources: [
    { sourceId: 1, kind: "GOOGLE_GSC", externalId: "x1", label: null },
    { sourceId: 3, kind: "GOOGLE_GBP", externalId: "x3", label: null },
    { sourceId: 5, kind: "GOOGLE_ADS", externalId: "5", label: null },
    { sourceId: 9, kind: "GHL", externalId: "loc", label: null },
  ],
};
const ctx = (over: Partial<ReportContext> = {}): ReportContext => ({
  agencyId: "A",
  clientAccountId: "c1",
  client: { name: "Smith Plumbing" },
  createdOn: "2026-01-01",
  agency: { brandName: "Bright Agency", logoUrl: null, accent: "#0f6e6a" },
  store,
  ...over,
});
const review = { reviewer: "Ann", starRating: 5, comment: null, reviewCreateTime: new Date("2026-11-10T00:00:00Z"), ownerReplyComment: "Thanks" };
const weekly = { tracked: ["plumber"], rows: [0, 1, 2, 3].map((week) => ({ week, query: "plumber", impressions: 10, posx: 50 })) };

beforeEach(() => {
  jest.clearAllMocks();
  mockLoaded.mockResolvedValue([
    { kind: "lsa", through: "2026-11-30" },
    { kind: "gsc", through: "2026-11-30" },
    { kind: "gbp", through: "2026-11-30" },
  ]);
  mockTotals.mockResolvedValue({ gscClicks: { current: 120, prior: 100 }, sessions: null, gbpCalls: { current: 11, prior: 9 } });
  mockCoverage.mockImplementation(async (_q: unknown, _c: unknown, win: WindowRange) => new Map([["c1", win.currentStart === NOV.currentStart ? { lsa: true, gsc: true, gbp: true } : {}]]));
  mockChannels.mockResolvedValue([{ channel: "lsa", spend: 228, spendPrior: 225, results: 6, resultsPrior: 5 }]);
  mockNames.mockResolvedValue([{ name: "sam whitfield", at: "2026-11-28T14:14:00.000Z" }]);
  mockWeekly.mockResolvedValue(weekly);
  mockReviews.mockResolvedValue([review]);
});

describe("readReportQuestions", () => {
  it("reads on the agency's tenant login and its own tenantDb", async () => {
    const q = await readReportQuestions(ctx(), NOV);
    expect(mockAccess).toHaveBeenCalled();
    for (const call of mockAccess.mock.calls) expect(call[1]).toEqual({ team: false });
    expect(mockTenantDb).toHaveBeenCalledWith("A");
    expect(mockTenantDb).not.toHaveBeenCalledWith("B");
    expect(q!.customers!.leads!.value).toBe(6);
    expect(q!.customers!.latest[0].name).toBe("Sam W.");
    expect(q!.found!.rating!.total).toBe(1);
  });

  it("never hands a HighLevel source to a reader", async () => {
    await readReportQuestions(ctx(), NOV);
    const handed = [mockLoaded, mockTotals, mockChannels, mockNames, mockWeekly, mockCoverage].flatMap((m) => m.mock.calls.map((c) => c[1]));
    for (const arg of handed) {
      const clients = (Array.isArray(arg) ? arg : [arg]) as StoreClient[];
      for (const c of clients) expect(c.sources.some((s) => s.kind === "GHL" || s.kind === "CALLRAIL")).toBe(false);
    }
  });

  it("bounds reviews to the period end", async () => {
    await readReportQuestions(ctx(), NOV);
    const [, args] = mockReviews.mock.calls[0];
    expect(args.where).toEqual({ clientAccountId: "c1", reviewCreateTime: { lt: new Date("2026-12-01T00:00:00Z") } });
  });

  it("hides a source the live window says is behind, and one stored only before the window", async () => {
    let q = await readReportQuestions(ctx(), NOV, { stale: ["lsa"] });
    expect(q!.customers!.leads).toBeNull();
    expect(q!.customers!.latest).toEqual([]);
    mockLoaded.mockResolvedValue([{ kind: "lsa", through: "2026-10-20" }]);
    q = await readReportQuestions(ctx(), NOV);
    expect(q!.customers).toBeNull();
    expect(q!.found!.pageOne).toBeNull();
  });

  it("reads last year only when that window is covered", async () => {
    await readReportQuestions(ctx(), NOV);
    expect(mockChannels).toHaveBeenCalledTimes(1);
    mockCoverage.mockImplementation(async () => new Map([["c1", { lsa: true, gsc: true, gbp: true }]]));
    mockChannels.mockClear();
    mockTotals.mockClear();
    const q = await readReportQuestions(ctx(), NOV);
    expect(mockChannels).toHaveBeenCalledTimes(2);
    expect(mockChannels.mock.calls[1][2]).toMatchObject({ currentStart: "2025-11-01", currentEnd: "2025-12-01" });
    expect(q!.customers!.leads!.lastYear).toBe(6);
    expect(mockTotals.mock.calls.some((c) => (c[2] as WindowRange).currentStart === "2025-11-01")).toBe(true);
  });

  it("page 1 needs two full weeks and Search Console loaded through the last of them", async () => {
    expect((await readReportQuestions(ctx(), NOV))!.found!.pageOne).toEqual({ value: 1, prev: 1 });
    // Search Console stopped mid-month: an empty last week would read as a drop to 0.
    mockLoaded.mockResolvedValue([
      { kind: "lsa", through: "2026-11-30" },
      { kind: "gsc", through: "2026-11-15" },
      { kind: "gbp", through: "2026-11-30" },
    ]);
    expect((await readReportQuestions(ctx(), NOV))!.found!.pageOne).toBeNull();
    mockWeekly.mockClear();
    await readReportQuestions(ctx(), { ...NOV, currentEnd: "2026-11-11", days: 10 });
    expect(mockWeekly).not.toHaveBeenCalled();
  });

  it("a failed store read leaves the rating; a failed rankings read leaves the rest", async () => {
    mockChannels.mockRejectedValue(new Error("boom"));
    let q = await readReportQuestions(ctx(), NOV);
    expect(q!.customers).toBeNull();
    expect(q!.found!.rating).not.toBeNull();
    mockChannels.mockResolvedValue([{ channel: "lsa", spend: 228, spendPrior: 225, results: 6, resultsPrior: 5 }]);
    mockWeekly.mockRejectedValue(new Error("boom"));
    q = await readReportQuestions(ctx(), NOV);
    expect(q!.found!.pageOne).toBeNull();
    expect(q!.customers!.leads!.value).toBe(6);
  });

  it("reuses what the report already read", async () => {
    const pre = {
      loaded: [{ kind: "lsa" as const, through: "2026-11-30" }],
      totals: { gscClicks: null, sessions: null, gbpCalls: null },
      coverage: { lsa: true },
    };
    const q = await readReportQuestions(ctx(), NOV, { pre });
    expect(mockLoaded).not.toHaveBeenCalled();
    expect(mockTotals.mock.calls.filter((c) => (c[2] as WindowRange).currentStart === NOV.currentStart)).toHaveLength(0);
    expect(mockCoverage.mock.calls.filter((c) => (c[2] as WindowRange).currentStart === NOV.currentStart)).toHaveLength(0);
    expect(q!.customers!.leads!.value).toBe(6);
  });

  it("with no store reads only the reviews", async () => {
    const q = await readReportQuestions(ctx({ store: null }), NOV);
    expect(mockWithStore).not.toHaveBeenCalled();
    expect(q!.found!.rating!.total).toBe(1);
  });
});
