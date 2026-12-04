// getClientReport with mocked store readers and tenantDb (the integration path needs a seeded
// analytics store; the readers themselves are covered by the portal analytics tests).
const NOW = new Date("2026-12-04T10:00:00Z");
process.env.ANALYTICS_TENANT_URL = "postgres://unused";

type Linked = { gsc?: boolean; ga?: boolean; gbp?: boolean };
let linked: Linked = { gsc: true, ga: true, gbp: true };
let storeOff = false;

const src = (analyticsKey: number, service: string) => ({ analyticsKey, service, externalId: `x${analyticsKey}`, label: null, active: true, releasedAt: null });
const clientRow = () => ({
  id: "c1",
  analyticsKey: 7,
  agencyId: "A",
  businessName: "Smith Plumbing",
  website: null,
  status: "ACTIVE",
  lsaCustomerId: null,
  dataSources: [
    {
      service: "GOOGLE",
      ids: [linked.gsc && src(1, "GOOGLE_GSC"), linked.ga && src(2, "GOOGLE_GA"), linked.gbp && src(3, "GOOGLE_GBP")].filter(Boolean),
    },
  ],
});

jest.mock("@/lib/tenant/db", () => ({
  tenantDb: (agencyId: string) => ({
    clientAccount: {
      findFirst: jest.fn(async ({ where }: { where: { id: string } }) => (agencyId === "A" && where.id === "c1" ? { businessName: "Smith Plumbing" } : null)),
      findMany: jest.fn(async () => (agencyId === "A" ? [clientRow()] : [])),
    },
  }),
}));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { agency: { findUnique: jest.fn(async () => ({ brandName: "Bright Agency", logoUrl: null, accentColor: "#0f6e6a" })) } },
}));
jest.mock("@/lib/platform/agency-info", () => ({
  getAgencyAnalytics: jest.fn(async () => (storeOff ? { analyticsKey: 1, enabled: false } : { analyticsKey: 1, enabled: true })),
}));
jest.mock("@/lib/analytics-store/db", () => ({
  withReader: jest.fn(),
  withTenantRead: jest.fn(async (_k: number, fn: (q: unknown) => unknown) => fn({})),
}));
const notes = jest.fn(async () => [{ id: "n1", body: "Rankings improved.", createdAt: new Date("2026-12-02T00:00:00Z") }]);
jest.mock("@/lib/reports/notes", () => ({ listReportNotes: (...a: unknown[]) => (notes as (...x: unknown[]) => unknown)(...a) }));

const kpi = (current: number, prior: number) => ({ current, prior, deltaPct: null });
let kpiData = { gsc: kpi(300, 200), sessions: kpi(900, 800), gbp: { ...kpi(40, 30), hasData: true } };
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const readKpis = jest.fn(async (..._a: unknown[]) => ({
  spend: { ...kpi(0, 0), fb: 0, google: 0 },
  leads: { ...kpi(0, 0), ghlForms: 0, lsa: 0 },
  calls: { ...kpi(0, 0), available: false },
  sessions: kpiData.sessions,
  gscClicks: kpiData.gsc,
  gscImpressions: kpi(0, 0),
  gbpActions: kpiData.gbp,
  leadsByDay: [],
}));
const day = (date: string, clicks: number) => ({ date, clicks, impressions: clicks * 10, ctr: 0.1, position: 5 });
let historyDaily = [day("2026-06-01", 100), day("2026-06-02", 100), day("2026-07-01", 150), day("2026-11-01", 300)];
const readSearchAndProfile = jest.fn(async (_q: unknown, _c: unknown, win: { currentStart: string }) => {
  const isHistory = win.currentStart < "2026-10-01";
  return {
    gsc: {
      daily: isHistory ? historyDaily : [],
      topQueries: isHistory
        ? []
        : [
            { query: "plumber near me", clicks: 40, impressions: 400, ctr: 0.1, position: 3.2, clicksPrior: 30, impressionsPrior: 300, ctrPrior: 0.1, positionPrior: 4.2 },
            { query: "water heater repair", clicks: 12, impressions: 200, ctr: 0.06, position: 8.4, clicksPrior: null, impressionsPrior: null, ctrPrior: null, positionPrior: null },
          ],
    },
    gbp: { summary: { current: { calls: 22 }, prior: { calls: 18 } } },
  };
});
let weekly: { week: string; query: string; impressions: number; posx: number }[] = [];
let weeklyThrows = false;
const wrow = (week: string, query: string, pos: number) => ({ week, query, impressions: 10, posx: pos * 10 });
let snapshot: { payload: unknown; fetchedAt: Date } | null = null;
jest.mock("@/lib/analytics-snapshots", () => ({ readSnapshot: jest.fn(async () => snapshot) }));
jest.mock("@/lib/seo-utils/grid-summary", () => ({ mapLocationsForClient: jest.fn(async () => []) }));
jest.mock("@/lib/analytics-store/read", () => ({
  ...jest.requireActual("@/lib/analytics-store/read"),
  readWeeklyQueryPositions: jest.fn(async () => {
    if (weeklyThrows) throw new Error("boom");
    return weekly;
  }),
  readKpis: (...a: unknown[]) => (readKpis as (...x: unknown[]) => unknown)(...a),
  readSearchAndProfile: (...a: unknown[]) => (readSearchAndProfile as (...x: unknown[]) => unknown)(...a),
}));

import { getClientReport, lastMonths, pickMonth } from "@/lib/reports/client-report";

beforeEach(() => {
  linked = { gsc: true, ga: true, gbp: true };
  storeOff = false;
  weekly = [];
  weeklyThrows = false;
  snapshot = null;
  kpiData = { gsc: kpi(300, 200), sessions: kpi(900, 800), gbp: { ...kpi(40, 30), hasData: true } };
  historyDaily = [day("2026-06-01", 100), day("2026-06-02", 100), day("2026-07-01", 150), day("2026-11-01", 300)];
});

describe("months", () => {
  it("lists the last 12 complete months, newest first", () => {
    const m = lastMonths(NOW);
    expect(m).toHaveLength(12);
    expect(m[0]).toBe("2026-11");
    expect(m[11]).toBe("2025-12");
  });
  it("accepts only listed months, else the latest", () => {
    const m = lastMonths(NOW);
    expect(pickMonth("2026-09", m)).toBe("2026-09");
    expect(pickMonth("2020-01", m)).toBe("2026-11");
    expect(pickMonth("2026-12", m)).toBe("2026-11");
    expect(pickMonth("junk", m)).toBe("2026-11");
    expect(pickMonth(undefined, m)).toBe("2026-11");
    expect(pickMonth(["2026-09"], m)).toBe("2026-11");
  });
});

describe("getClientReport", () => {
  it("returns KPI values with prev, agency brand and notes", async () => {
    const r = await getClientReport("A", "c1", "2026-11", NOW);
    expect(r.client.name).toBe("Smith Plumbing");
    expect(r.agency).toEqual({ brandName: "Bright Agency", logoUrl: null, accent: "#0f6e6a" });
    expect(r.month).toBe("2026-11");
    expect(r.empty).toBe(false);
    expect(r.kpis.find((k) => k.key === "gscClicks")).toMatchObject({ value: 300, prev: 200 });
    expect(r.kpis.find((k) => k.key === "sessions")).toMatchObject({ value: 900, prev: 800 });
    expect(r.kpis.find((k) => k.key === "gbpActions")).toMatchObject({ value: 40, prev: 30 });
    expect(r.hero.calls).toEqual({ value: 22, prev: 18 });
    expect(r.hero.third).toEqual({ label: "Website sessions", value: 900, prev: 800 });
    expect(r.topSearches[0]).toEqual({ query: "plumber near me", clicks: 40, position: 3.2, positionChange: 1 });
    expect(r.topSearches[1].positionChange).toBeNull();
    expect(r.notes).toEqual([{ body: "Rankings improved.", createdAt: "2026-12-02T00:00:00.000Z" }]);
  });

  it("before/after starts at the first full month with data", async () => {
    const r = await getClientReport("A", "c1", "2026-11", NOW);
    expect(r.hero.beforeAfter).toEqual({ from: 200, to: 300, fromMonth: "2026-06" });
  });

  it("skips a first month that began mid-month", async () => {
    historyDaily = [day("2026-06-15", 100), day("2026-07-01", 150), day("2026-11-01", 300)];
    const r = await getClientReport("A", "c1", "2026-11", NOW);
    expect(r.hero.beforeAfter).toEqual({ from: 150, to: 300, fromMonth: "2026-07" });
  });

  it("has no before/after when the first month is the selected one", async () => {
    historyDaily = [day("2026-11-01", 300)];
    const r = await getClientReport("A", "c1", "2026-11", NOW);
    expect(r.hero.beforeAfter).toBeNull();
  });

  it("with no data: empty, values null with a reason, never 0", async () => {
    kpiData = { gsc: kpi(0, 0), sessions: kpi(0, 0), gbp: { ...kpi(0, 0), hasData: false } };
    historyDaily = [];
    const r = await getClientReport("A", "c1", "2026-11", NOW);
    expect(r.empty).toBe(true);
    for (const k of r.kpis) {
      expect(k.value).toBeNull();
      expect(k.reason).toBeTruthy();
    }
    expect(r.hero).toEqual({ beforeAfter: null, calls: null, third: null });
    expect(r.topSearches).toEqual([]);
  });

  it("compares with the previous calendar month, not the previous N days", async () => {
    readKpis.mockClear();
    await getClientReport("A", "c1", "2026-03", NOW);
    expect(readKpis.mock.calls[0][2]).toEqual({
      currentStart: "2026-03-01",
      currentEnd: "2026-04-01",
      priorStart: "2026-02-01",
      priorEnd: "2026-03-01",
      days: 31,
    });
    readKpis.mockClear();
    await getClientReport("A", "c1", "2026-11", NOW);
    expect(readKpis.mock.calls[0][2]).toMatchObject({ priorStart: "2026-10-01", priorEnd: "2026-11-01", days: 30 });
  });

  it("a failed store read says so instead of 'not connected'", async () => {
    readKpis.mockRejectedValueOnce(new Error("boom"));
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    const r = await getClientReport("A", "c1", "2026-11", NOW);
    spy.mockRestore();
    expect(r.empty).toBe(true);
    expect(r.kpis.map((k) => k.reason)).toEqual(["Couldn't load this month", "Couldn't load this month", "Couldn't load this month"]);
  });

  it("an unconnected source says so", async () => {
    linked = { gsc: true };
    const r = await getClientReport("A", "c1", "2026-11", NOW);
    expect(r.kpis.find((k) => k.key === "sessions")).toMatchObject({ value: null, reason: "Google Analytics isn't connected" });
    expect(r.hero.third).toBeNull();
  });

  it("analytics off for the agency reads as empty, without querying the store", async () => {
    storeOff = true;
    readKpis.mockClear();
    const r = await getClientReport("A", "c1", "2026-11", NOW);
    expect(r.empty).toBe(true);
    expect(readKpis).not.toHaveBeenCalled();
  });

  it("another agency's client is not found", async () => {
    await expect(getClientReport("B", "c1", "2026-11", NOW)).rejects.toThrow("Report not found");
  });

  it("falls back to the latest month for an unlisted one", async () => {
    const r = await getClientReport("A", "c1", "1999-01", NOW);
    expect(r.month).toBe("2026-11");
  });
});

describe("rankings, map grid and ai visibility", () => {
  it("are null with no stored data", async () => {
    const r = await getClientReport("A", "c1", "2026-11", NOW);
    expect(r.rankings).toBeNull();
    expect(r.mapGrid).toBeNull();
    expect(r.aiVisibility).toBeNull();
  });

  it("buckets each week to the tracked queries", async () => {
    weekly = [
      wrow("2026-11-02", "a", 2), wrow("2026-11-02", "b", 8), wrow("2026-11-02", "c", 15), wrow("2026-11-02", "d", 40),
      wrow("2026-11-09", "a", 2), wrow("2026-11-09", "b", 3), wrow("2026-11-09", "c", 9), wrow("2026-11-09", "d", 40),
    ];
    const r = await getClientReport("A", "c1", "2026-11", NOW);
    expect(r.rankings!.weeks).toEqual([
      { top3: 1, top10: 1, top20: 1, rest: 1 },
      { top3: 2, top10: 1, top20: 0, rest: 1 },
    ]);
    for (const w of r.rankings!.weeks) expect(w.top3 + w.top10 + w.top20 + w.rest).toBe(4);
    expect(r.rankings).toMatchObject({ top3: 2, top10: 3, gained: 1 });
  });

  it("keeps the rest of the report when the rankings read throws", async () => {
    weeklyThrows = true;
    const r = await getClientReport("A", "c1", "2026-11", NOW);
    expect(r.rankings).toBeNull();
    expect(r.kpis.find((k) => k.key === "gscClicks")!.value).toBe(300);
  });

  it("reads the cached llm visibility per engine", async () => {
    snapshot = {
      fetchedAt: NOW,
      payload: { models: ["Claude Haiku", "GPT-4.1 mini"], prompts: [{ cells: [{ model: "Claude Haiku", mentioned: true }, { model: "GPT-4.1 mini", mentioned: false }] }] },
    };
    const r = await getClientReport("A", "c1", "2026-11", NOW);
    expect(r.aiVisibility).toEqual([{ engine: "Claude Haiku", mentioned: true }, { engine: "GPT-4.1 mini", mentioned: false }]);
  });
});
