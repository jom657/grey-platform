// getClientReport with mocked store readers and tenantDb (the integration path needs a seeded
// analytics store; the readers themselves are covered by the portal analytics tests).
const NOW = new Date("2026-12-06T10:00:00Z");
process.env.ANALYTICS_TENANT_URL = "postgres://unused";

type Linked = { gsc?: boolean; ga?: boolean; gbp?: boolean; ads?: boolean; fb?: boolean; lsa?: boolean };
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
  lsaCustomerId: linked.lsa ? "x5" : null,
  dataSources: [
    {
      service: "GOOGLE",
      ids: [
        linked.gsc && src(1, "GOOGLE_GSC"),
        linked.ga && src(2, "GOOGLE_GA"),
        linked.gbp && src(3, "GOOGLE_GBP"),
        linked.ads && src(4, "GOOGLE_ADS"),
        linked.lsa && src(5, "GOOGLE_ADS"),
        linked.fb && src(6, "FACEBOOK_ADS"),
      ].filter(Boolean),
    },
  ],
});

jest.mock("@/lib/tenant/db", () => ({
  tenantDb: (agencyId: string) => ({
    clientAccount: {
      findFirst: jest.fn(async ({ where }: { where: { id: string } }) => (agencyId === "A" && where.id === "c1" ? { businessName: "Smith Plumbing", createdAt: new Date("2026-09-15T10:00:00Z") } : null)),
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
const withReader = jest.fn();
const withTenantRead = jest.fn(async (_k: number, fn: (q: unknown) => unknown) => fn({}));
jest.mock("@/lib/analytics-store/db", () => ({
  withReader: (...a: unknown[]) => (withReader as (...x: unknown[]) => unknown)(...a),
  withTenantRead: (...a: unknown[]) => (withTenantRead as (...x: unknown[]) => unknown)(...a),
}));
let workFails = false;
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const readWorkDone = jest.fn(async (..._a: unknown[]) => {
  if (workFails) throw new Error("boom");
  return { items: [{ day: "2026-11-05", kind: "MANUAL", text: "Added a citation", url: null, ref: null }, { day: "2026-11-06", kind: "BLOG_POST", text: "Blog post: Leaks", url: "https://x.com/leaks", ref: null, hidden: true }], more: 0 };
});
jest.mock("@/lib/reports/work-done", () => ({ readWorkDoneRange: (...a: unknown[]) => (readWorkDone as (...x: unknown[]) => unknown)(...a) }));
const getPlan = jest.fn(async () => ({ body: "Two more blog posts.", updatedAt: "2026-12-01T00:00:00.000Z" }));
jest.mock("@/lib/reports/work-items", () => ({ getPlan: (...a: unknown[]) => (getPlan as (...x: unknown[]) => unknown)(...a) }));
type GoalRow = { goal: string | null; strategy: string | null; roadmap90: string | null; roadmap3to6: string | null; roadmap7to9: string | null; roadmap12: string | null; startedOn: string | null; updatedAt: string } | null;
let goalsRow: GoalRow = null;
const goalsThrow = false;
const getGoals = jest.fn(async () => {
  if (goalsThrow) throw new Error("boom");
  return goalsRow;
});
jest.mock("@/lib/reports/goals", () => ({
  ...jest.requireActual("@/lib/reports/goals"),
  getGoals: (...a: unknown[]) => (getGoals as (...x: unknown[]) => unknown)(...a),
}));
const notes = jest.fn(async () => [{ id: "n1", body: "Rankings improved.", createdAt: new Date("2026-12-02T00:00:00Z") }]);
jest.mock("@/lib/reports/notes", () => ({ listReportNotes: (...a: unknown[]) => (notes as (...x: unknown[]) => unknown)(...a) }));

const kpi = (current: number, prior: number) => ({ current, prior, deltaPct: null });
type KpiData = { gsc: ReturnType<typeof kpi>; sessions: ReturnType<typeof kpi>; gbp: ReturnType<typeof kpi> & { hasData: boolean }; spend?: ReturnType<typeof kpi>; leads?: ReturnType<typeof kpi> };
let kpiData: KpiData = { gsc: kpi(300, 200), sessions: kpi(900, 800), gbp: { ...kpi(40, 30), hasData: true } };
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const readKpis = jest.fn(async (..._a: unknown[]) => ({
  spend: { ...(kpiData.spend ?? kpi(0, 0)), fb: 0, google: 0, lsa: 0 },
  leads: { ...(kpiData.leads ?? kpi(0, 0)), ghlForms: 0, lsa: 0 },
  calls: { ...kpi(0, 0), available: false },
  sessions: kpiData.sessions,
  gscClicks: kpiData.gsc,
  gscImpressions: kpi(0, 0),
  gbpActions: kpiData.gbp,
  leadsByDay: [],
}));
const day = (date: string, clicks: number) => ({ date, clicks, impressions: clicks * 10, ctr: 0.1, position: 5 });
let gbpHasData = true;
const historyDaily = [day("2026-06-01", 100), day("2026-06-02", 100), day("2026-07-01", 150), day("2026-11-01", 300)];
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
    gbp: { hasData: gbpHasData, summary: { current: { calls: 22 }, prior: { calls: 18 } } },
  };
});
// The long history read (Before vs after, month history): daily series only.
const readSearchHistory = jest.fn(async (q: unknown, c: unknown, win: { currentStart: string }) => {
  const r = await readSearchAndProfile(q, c, win);
  return { gsc: { daily: r.gsc.daily }, gbp: { daily: [] } };
});
// The month / live window read: same shape as readSearchAndProfile's non-history branch, plus GA.
const readDashboardSources = jest.fn(async (q: unknown, c: unknown, win: { currentStart: string }) => ({
  ...(await readSearchAndProfile(q, c, win)),
  ga: null,
}));
const weekly: { tracked: string[]; rows: { week: number; query: string; impressions: number; posx: number }[] } = { tracked: [], rows: [] };
const gridLinks: { linkId: string; label: string; ranAt: string; keywords: unknown[] }[] = [];
const weeklyThrows = false;
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const readWeekly = jest.fn(async (..._a: unknown[]) => {
  if (weeklyThrows) throw new Error("boom");
  return weekly;
});
const snapshot: { payload: unknown; fetchedAt: Date } | null = null;
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const readSnapshot = jest.fn(async (..._a: unknown[]) => snapshot);
jest.mock("@/lib/analytics-snapshots", () => ({ readSnapshot: (...a: unknown[]) => (readSnapshot as (...x: unknown[]) => unknown)(...a) }));
const mapLocationsForClient = jest.fn(async () => gridLinks);
jest.mock("@/lib/seo-utils/grid-summary", () => ({ mapLocationsForClient: (...a: unknown[]) => (mapLocationsForClient as (...x: unknown[]) => unknown)(...a) }));
type Kind = "gsc" | "ga" | "ads" | "fb" | "lsa" | "gbp" | "forms";
let loaded: { kind: Kind; through: string }[] = [];
let coverage: Partial<Record<Kind, boolean>> = {};
const readLoadedThrough = jest.fn(async () => loaded);
const readCoverage = jest.fn(async () => new Map([["c1", coverage]]));
jest.mock("@/lib/analytics-store/read", () => ({
  ...jest.requireActual("@/lib/analytics-store/read"),
  readLoadedThrough: (...a: unknown[]) => (readLoadedThrough as (...x: unknown[]) => unknown)(...a),
  readCoverage: (...a: unknown[]) => (readCoverage as (...x: unknown[]) => unknown)(...a),
  readWeeklyQueryPositions: (...a: unknown[]) => readWeekly(...a),
  readKpis: (...a: unknown[]) => (readKpis as (...x: unknown[]) => unknown)(...a),
  readSearchAndProfile: (...a: unknown[]) => (readSearchAndProfile as (...x: unknown[]) => unknown)(...a),
  readSearchHistory: (...a: unknown[]) => (readSearchHistory as (...x: unknown[]) => unknown)(...a),
  readDashboardSources: (...a: unknown[]) => (readDashboardSources as (...x: unknown[]) => unknown)(...a),
}));

import { periodWindow, validPeriod, buildSnapshot } from "../snapshot";

const P = { start: "2026-11-01", end: "2026-11-30" };

beforeEach(() => {
  linked = { gsc: true, ga: true, gbp: true };
  storeOff = false;
  kpiData = { gsc: kpi(300, 200), sessions: kpi(900, 800), gbp: { ...kpi(40, 30), hasData: true } };
  gbpHasData = true;
  workFails = false;
  goalsRow = null;
  loaded = [];
  coverage = {};
  readWorkDone.mockClear();
});

describe("periodWindow", () => {
  it("for Nov 1-30 has a 30-day prior Oct 2-31", () => {
    expect(periodWindow("2026-11-01", "2026-11-30")).toEqual({ currentStart: "2026-11-01", currentEnd: "2026-12-01", priorStart: "2026-10-02", priorEnd: "2026-11-01", days: 30 });
  });
});

describe("validPeriod", () => {
  it("rejects an end after today and a start two months back", () => {
    expect(() => validPeriod("2026-12-01", "2026-12-07", "2026-12", NOW)).toThrow("Pick dates in this month or the one before");
    expect(() => validPeriod("2026-10-30", "2026-11-20", "2026-12", NOW)).toThrow("Pick dates in this month or the one before");
    expect(() => validPeriod("2026-11-20", "2026-11-10", "2026-12", NOW)).toThrow();
    expect(() => validPeriod("2026-11-20", "2026-12-06", "2026-12", NOW)).not.toThrow();
  });
});

describe("buildSnapshot", () => {
  it("leaves out sources that aren't linked and never returns a 0 for them", async () => {
    linked = { gsc: true };
    loaded = [{ kind: "gsc", through: "2026-11-30" }];
    coverage = { gsc: true };
    const s = await buildSnapshot("A", "c1", P, NOW);
    expect(s.headline).toEqual([{ key: "gscClicks", label: "Clicks from Google", value: 300, prev: 200, shown: true }]);
    expect(s.clientName).toBe("Smith Plumbing");
    expect(s.brandName).toBe("Bright Agency");
  });
  it("leaves out a linked source with nothing stored in the window, and prev is null when the prior isn't covered", async () => {
    loaded = [{ kind: "gsc", through: "2026-10-20" }, { kind: "ga", through: "2026-11-30" }];
    coverage = { ga: false };
    const s = await buildSnapshot("A", "c1", P, NOW);
    expect(s.headline).toEqual([{ key: "sessions", label: "Website visits", value: 900, prev: null, shown: true }]);
  });
  it("keeps a real 0 for a covered source", async () => {
    kpiData.gsc = kpi(0, 0);
    loaded = [{ kind: "gsc", through: "2026-11-30" }];
    coverage = { gsc: true };
    const s = await buildSnapshot("A", "c1", P, NOW);
    expect(s.headline).toEqual([{ key: "gscClicks", label: "Clicks from Google", value: 0, prev: null, shown: true }]);
  });
  it("with no data and no work returns empty headline and work", async () => {
    storeOff = true;
    readWorkDone.mockResolvedValueOnce({ items: [], more: 0 });
    workFails = true;
    const s = await buildSnapshot("A", "c1", P, NOW);
    expect(s.headline).toEqual([]);
    expect(s.work).toEqual([]);
    expect(s.improvedCandidates).toEqual([]);
  });
  it("marks hidden work items hidden, and seeds notes, plan and goals", async () => {
    const s = await buildSnapshot("A", "c1", P, NOW);
    expect(s.work).toEqual([
      { kind: "MANUAL", title: "Added a citation", url: null, doneOn: "2026-11-05", hidden: false },
      { kind: "BLOG_POST", title: "Blog post: Leaks", url: "https://x.com/leaks", doneOn: "2026-11-06", hidden: true },
    ]);
    expect(s.comingUp).toBe("Two more blog posts.");
    expect(s.notesSeed).toBe("Rankings improved.");
    expect(s.goals).toBeNull();
  });
});
