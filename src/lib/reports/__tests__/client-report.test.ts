// getClientReport with mocked store readers and tenantDb (the integration path needs a seeded
// analytics store; the readers themselves are covered by the portal analytics tests).
const NOW = new Date("2026-12-04T10:00:00Z");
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
  return { items: [{ day: "2026-12-01", kind: "MANUAL", text: "Added a citation", url: null, ref: null }], more: 0 };
});
jest.mock("@/lib/reports/work-done", () => ({ readWorkDone: (...a: unknown[]) => (readWorkDone as (...x: unknown[]) => unknown)(...a) }));
const getPlan = jest.fn(async () => ({ body: "Two more blog posts.", updatedAt: "2026-12-01T00:00:00.000Z" }));
jest.mock("@/lib/reports/work-items", () => ({ getPlan: (...a: unknown[]) => (getPlan as (...x: unknown[]) => unknown)(...a) }));
type GoalRow = { goal: string | null; strategy: string | null; roadmap90: string | null; roadmap3to6: string | null; roadmap7to9: string | null; roadmap12: string | null; startedOn: string | null; updatedAt: string } | null;
let goalsRow: GoalRow = null;
let goalsThrow = false;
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
let weekly: { tracked: string[]; rows: { week: number; query: string; impressions: number; posx: number }[] } = { tracked: [], rows: [] };
let gridLinks: { linkId: string; label: string; ranAt: string; keywords: unknown[] }[] = [];
let weeklyThrows = false;
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const readWeekly = jest.fn(async (..._a: unknown[]) => {
  if (weeklyThrows) throw new Error("boom");
  return weekly;
});
const wrow = (week: number, query: string, pos: number) => ({ week, query, impressions: 10, posx: pos * 10 });
let snapshot: { payload: unknown; fetchedAt: Date } | null = null;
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

type StoredReport = { month: string; status: "DRAFT" | "PUBLISHED"; content: unknown; publishedAt: Date | null };
let storedReports: StoredReport[] = [];
const publishedContent = (month: string) => ({
  v: 1,
  headline: [{ key: "calls", label: "Calls", value: 31, prev: 25, shown: true }],
  verdict: `Published verdict for ${month}`,
  summary: "A good month.",
  improved: [],
  work: [],
  comingUp: "",
  note: "",
  goals: null,
});
const listMonthlyReports = jest.fn(async (_a: string, _c: string, months: string[]) => storedReports.filter((r) => months.includes(r.month)));
const latestPublished = jest.fn(async () => {
  const p = storedReports.filter((r) => r.status === "PUBLISHED").sort((a, b) => b.month.localeCompare(a.month))[0];
  return p ? { month: p.month } : null;
});
const getPublishedContent = jest.fn(async (_a: string, _c: string, month: string) => {
  const r = storedReports.find((x) => x.month === month && x.status === "PUBLISHED");
  return r ? { content: r.content, publishedAt: r.publishedAt!, periodStart: `${month}-01`, periodEnd: `${month}-30` } : null;
});
jest.mock("@/lib/reports/monthly/store", () => ({
  listMonthlyReports: (...a: unknown[]) => (listMonthlyReports as (...x: unknown[]) => unknown)(...a),
  latestPublished: (...a: unknown[]) => (latestPublished as (...x: unknown[]) => unknown)(...a),
  getPublishedContent: (...a: unknown[]) => (getPublishedContent as (...x: unknown[]) => unknown)(...a),
}));

const readReportMapGrids = jest.fn(async (..._a: unknown[]): Promise<unknown[]> => []);
jest.mock("@/lib/map-grids/report", () => ({
  ...jest.requireActual("@/lib/map-grids/report"),
  readReportMapGrids: (...a: unknown[]) => readReportMapGrids(...a),
}));

const mockQuestions = jest.fn();
jest.mock("@/lib/reports/questions", () => ({
  ...jest.requireActual("@/lib/reports/questions"),
  readReportQuestions: (...a: unknown[]) => mockQuestions(...a),
}));
import { getClientReport, getLiveClientReport, lastMonths, loadClientLinkReport, pickMonth } from "@/lib/reports/client-report";

beforeEach(() => {
  linked = { gsc: true, ga: true, gbp: true };
  storeOff = false;
  weekly = { tracked: [], rows: [] };
  gridLinks = [];
  weeklyThrows = false;
  snapshot = null;
  kpiData = { gsc: kpi(300, 200), sessions: kpi(900, 800), gbp: { ...kpi(40, 30), hasData: true } };
  historyDaily = [day("2026-06-01", 100), day("2026-06-02", 100), day("2026-07-01", 150), day("2026-11-01", 300)];
  gbpHasData = true;
  workFails = false;
  loaded = [];
  coverage = {};
  storedReports = [];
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

  it("sets headline, verdict and no goals by default", async () => {
    const r = await getClientReport("A", "c1", "2026-11", NOW);
    expect(r.headline.map((x) => x.key)).toEqual(["calls", "gscClicks", "sessions", "gbpActions"]);
    expect(r.verdict).toBe("More people found you on Google in November, and 4 more of them called.");
    expect(r.analyticsVerdict).toBe("Google is sending you more customers.");
    expect(r.goals).toBeNull();
  });

  it("returns goals with progress from the client's created day, or startedOn when set", async () => {
    const base = { goal: "Rank first for plumber", strategy: null, roadmap90: "Fix the site", roadmap3to6: null, roadmap7to9: null, roadmap12: null, updatedAt: "x" };
    goalsRow = { ...base, startedOn: null };
    let r = await getClientReport("A", "c1", "2026-11", NOW);
    expect(r.goals).toMatchObject({ goal: "Rank first for plumber", roadmap: { d90: "Fix the site", m3to6: null, m7to9: null, m12: null } });
    const fromCreated = r.goals?.progress;
    goalsRow = { ...base, startedOn: "2025-01-01" };
    r = await getClientReport("A", "c1", "2026-11", NOW);
    expect(r.goals?.progress.phase).toBe(3);
    expect(fromCreated).toMatchObject({ phase: 0, month: 3 });
    goalsRow = { ...base, goal: null, roadmap90: null, startedOn: "2025-01-01" };
    r = await getClientReport("A", "c1", "2026-11", NOW);
    expect(r.goals).toBeNull();
    goalsRow = null;
  });

  it("a failing goals read leaves goals null", async () => {
    goalsThrow = true;
    const r = await getClientReport("A", "c1", "2026-11", NOW);
    goalsThrow = false;
    expect(r.goals).toBeNull();
    expect(r.client.name).toBe("Smith Plumbing");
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

describe("dashboard analytics", () => {
  it("builds a history ending on the month and leaves unfed parts null", async () => {
    gbpHasData = false;
    const r = await getClientReport("A", "c1", "2026-11", NOW);
    expect(r.analytics.history?.metric).toBe("clicks");
    expect(r.analytics.history?.months.at(-1)).toEqual({ month: "2026-11", n: 300 });
    expect(r.analytics.channels).toBeNull();
    expect(r.analytics.profile).toBeNull();
  });
  it("is all null with no store", async () => {
    storeOff = true;
    const r = await getClientReport("A", "c1", "2026-11", NOW);
    expect(r.analytics).toEqual({ search: null, channels: null, profile: null, history: null });
  });
});

describe("sections no view renders", () => {
  it("the built report reads no rankings, map grid or AI visibility", async () => {
    readWeekly.mockClear();
    mapLocationsForClient.mockClear();
    readSnapshot.mockClear();
    const r = await getClientReport("A", "c1", "2026-11", NOW);
    expect(r).not.toHaveProperty("rankings");
    expect(r).not.toHaveProperty("mapGrid");
    expect(r).not.toHaveProperty("aiVisibility");
    expect(readWeekly).not.toHaveBeenCalled();
    expect(mapLocationsForClient).not.toHaveBeenCalled();
    expect(readSnapshot).not.toHaveBeenCalled();
  });
});

describe("getClientReport: work done and notes", () => {
  it("a failed notes read leaves notes empty", async () => {
    notes.mockRejectedValueOnce(new Error("boom"));
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    const r = await getClientReport("A", "c1", "2026-11", NOW);
    spy.mockRestore();
    expect(r.notes).toEqual([]);
    expect(r.kpis.find((k) => k.key === "gscClicks")!.value).toBe(300);
  });

  it("includes the month's work done, with no live parts", async () => {
    readWorkDone.mockClear();
    const r = await getClientReport("A", "c1", "2026-11", NOW);
    expect(readWorkDone).toHaveBeenCalledWith("A", "c1", "2026-11", expect.anything());
    expect(r.workDone.items).toHaveLength(1);
    expect(r.live).toBeNull();
    expect(r.plan).toBeNull();
    expect(r.liveFallback).toBeNull();
  });
});

describe("getLiveClientReport", () => {
  const DEC10 = new Date("2026-12-10T09:00:00Z");
  const loadAll = (through: string, kinds: Kind[] = ["gsc", "ga", "gbp"]) => kinds.map((kind) => ({ kind, through }));
  const coverAll = (kinds: Kind[] = ["gsc", "ga", "gbp"]) => Object.fromEntries(kinds.map((k) => [k, true]));

  it("shows the connected tiles in order, with labels and the plan", async () => {
    loaded = loadAll("2026-12-08");
    coverage = coverAll();
    const r = await getLiveClientReport("A", "c1", DEC10);
    expect(r.month).toBe("2026-12");
    expect(r.months[0]).toBe("2026-11");
    expect(r.liveFallback).toBeNull();
    expect(r.live!.tiles.map((t) => t.key)).toEqual(["calls", "gscClicks", "sessions", "gbpActions"]);
    expect(r.live!.tiles.map((t) => t.label)).toEqual(["Calls", "Search clicks", "Website visits", "Profile actions"]);
    expect(r.live!.tiles[0]).toMatchObject({ value: 22, prev: 18 });
    expect(r.live!.tiles[2]).toMatchObject({ value: 900, prev: 800 });
    expect(r.live).toMatchObject({ through: "2026-12-08", currentLabel: "Dec 1–8", priorLabel: "Nov 1–8", failed: false });
    expect(r.empty).toBe(false);
    expect(readKpis.mock.calls.at(-1)![2]).toMatchObject({ currentStart: "2026-12-01", currentEnd: "2026-12-09", priorStart: "2026-11-01", priorEnd: "2026-11-09" });
    expect(r.plan).toEqual({ body: "Two more blog posts.", updatedAt: "2026-12-01T00:00:00.000Z" });
    expect(r.workDone.items).toHaveLength(1);
  });

  it("adds Leads and Cost per lead (no Ad spend tile) with ads and 4 leads", async () => {
    linked = { gsc: true, ga: true, gbp: true, ads: true, lsa: true };
    loaded = loadAll("2026-12-08", ["gsc", "ga", "ads", "lsa", "gbp"]);
    coverage = coverAll(["gsc", "ga", "ads", "lsa", "gbp"]);
    kpiData = { ...kpiData, spend: kpi(400, 300), leads: kpi(4, 3) };
    const r = await getLiveClientReport("A", "c1", DEC10);
    const tiles = r.live!.tiles;
    expect(tiles.map((t) => t.key)).toEqual(["calls", "leads", "gscClicks", "sessions", "gbpActions", "cpl"]);
    expect(tiles.find((t) => t.key === "cpl")).toMatchObject({ label: "Cost per lead", value: 100, prev: 100, lowerIsBetter: true });
  });

  it("has no Cost per lead with fewer than 3 leads", async () => {
    linked = { gsc: true, ga: true, gbp: true, fb: true, lsa: true };
    loaded = loadAll("2026-12-08", ["gsc", "ga", "fb", "lsa", "gbp"]);
    coverage = coverAll(["gsc", "ga", "fb", "lsa", "gbp"]);
    kpiData = { ...kpiData, spend: kpi(400, 300), leads: kpi(2, 3) };
    const r = await getLiveClientReport("A", "c1", DEC10);
    expect(r.live!.tiles.map((t) => t.key)).toEqual(["calls", "leads", "gscClicks", "sessions", "gbpActions"]);
  });

  it("a stale source's tiles say when it last updated, with no change", async () => {
    loaded = [...loadAll("2026-12-09", ["gsc", "ga"]), { kind: "gbp", through: "2026-12-03" }];
    coverage = coverAll();
    const r = await getLiveClientReport("A", "c1", DEC10);
    const byKey = Object.fromEntries(r.live!.tiles.map((t) => [t.key, t]));
    expect(byKey.calls).toMatchObject({ value: 22, prev: null, reason: "Not updated since Dec 3" });
    expect(byKey.gbpActions).toMatchObject({ value: 40, prev: null, reason: "Not updated since Dec 3" });
    expect(byKey.gscClicks).toMatchObject({ prev: 200 });
    expect(byKey.gscClicks.reason).toBeUndefined();
    expect(r.live!.through).toBe("2026-12-09");
  });

  it("marks stale tiles and drops them from the headline", async () => {
    loaded = [...loadAll("2026-12-09", ["gsc", "ga"]), { kind: "gbp", through: "2026-12-03" }];
    coverage = coverAll();
    const r = await getLiveClientReport("A", "c1", DEC10);
    expect(r.live!.tiles.find((t) => t.key === "calls")).toMatchObject({ stale: true });
    expect(r.live!.tiles.find((t) => t.key === "gscClicks")!.stale).toBeUndefined();
    expect(r.headline.map((h) => h.key)).toEqual(["gscClicks", "sessions"]);
  });

  it("a newly linked profile with nothing loaded has no Calls headline, never 0", async () => {
    loaded = loadAll("2026-12-08", ["gsc", "ga"]);
    coverage = coverAll(["gsc", "ga"]);
    gbpHasData = false;
    const r = await getLiveClientReport("A", "c1", DEC10);
    expect(r.live!.tiles.find((t) => t.key === "calls")).toMatchObject({ noData: true });
    expect(r.live!.tiles.find((t) => t.key === "gbpActions")).toMatchObject({ noData: true });
    expect(r.headline.map((h) => h.key)).toEqual(["gscClicks", "sessions"]);
    expect(r.headline.some((h) => h.value === 0)).toBe(false);
  });

  it("a tile whose source kind isn't loaded at all is noData", async () => {
    loaded = loadAll("2026-12-08", ["gsc", "gbp"]);
    coverage = coverAll();
    const r = await getLiveClientReport("A", "c1", DEC10);
    expect(r.live!.tiles.find((t) => t.key === "sessions")).toMatchObject({ noData: true });
  });

  it("builds the live headline, analytics (GA, coverage-gated prev) and a history ending this month", async () => {
    loaded = loadAll("2026-12-08");
    coverage = { gsc: true, ga: false, gbp: true };
    readDashboardSources.mockImplementationOnce(async (q: unknown, c: unknown, win: { currentStart: string }) => {
      const base = await readSearchAndProfile(q, c, win);
      return {
        ...base,
        gsc: { ...base.gsc, summary: { clicks: 300, impressions: 3000, avgPosition: 5 }, priorSummary: { clicks: 200, impressions: 2000, avgPosition: 6 } },
        ga: { sessionsByChannel: [{ channel: "Organic Search", sessions: 700 }, { channel: "Direct", sessions: 200 }] } as never,
      } as never;
    });
    const r = await getLiveClientReport("A", "c1", DEC10);
    expect(r.headline.find((h) => h.key === "gscClicks")).toMatchObject({ value: 300, prev: 200 });
    expect(r.headline.find((h) => h.key === "sessions")).toMatchObject({ value: 900, prev: null }); // ga uncovered: no change shown
    expect(readDashboardSources).toHaveBeenCalled();
    expect(r.analytics.search).toMatchObject({ clicks: { value: 300, prev: 200 } }); // gsc covered: change shown
    expect(r.analytics.channels?.map((c) => c.name)).toEqual(["Google search", "Typed it in"]);
    expect(r.analytics.history?.months.at(-1)?.month).toBe("2026-12");
  });

  it("the before and after history starts 18 months before last month, as before", async () => {
    loaded = loadAll("2026-12-08");
    coverage = coverAll();
    readSearchHistory.mockClear();
    await getLiveClientReport("A", "c1", DEC10);
    const starts = readSearchHistory.mock.calls.map((c) => c[2].currentStart);
    expect(starts).toContain("2025-05-01"); // Nov 2026 minus 18 months
  });

  it("an uncovered source keeps its number without a change", async () => {
    loaded = loadAll("2026-12-08");
    coverage = { gsc: true, ga: false, gbp: true };
    const r = await getLiveClientReport("A", "c1", DEC10);
    expect(r.live!.tiles.find((t) => t.key === "sessions")).toMatchObject({ value: 900, prev: null, reason: "No earlier data yet" });
  });

  it("lists what improved: a search into the top 3 over 5 weeks ending on the loaded day, and tiles up", async () => {
    loaded = loadAll("2026-12-08");
    coverage = coverAll();
    weekly = { tracked: ["emergency plumber"], rows: [wrow(0, "emergency plumber", 8), wrow(4, "emergency plumber", 3)] };
    readWeekly.mockClear();
    const r = await getLiveClientReport("A", "c1", DEC10);
    expect(readWeekly).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ currentStart: "2026-11-04", currentEnd: "2026-12-09" }));
    expect(r.live!.improved[0]).toBe('"emergency plumber" moved from 8 to 3 on Google');
    expect(r.live!.improved).toContain("Search clicks up 50%");
  });

  it("falls back to last month's report before 3 days are loaded", async () => {
    const DEC2 = new Date("2026-12-02T09:00:00Z");
    loaded = loadAll("2026-12-01");
    readWorkDone.mockClear();
    readKpis.mockClear();
    const r = await getLiveClientReport("A", "c1", DEC2);
    expect(r.month).toBe("2026-11");
    expect(r.live).toBeNull();
    expect(r.liveFallback).toEqual({ startsOn: "2026-12-04" }); // Dec 1 loaded on Dec 2: one day of source lag
    expect(readWorkDone).toHaveBeenCalledTimes(1);
    expect(readWorkDone).toHaveBeenCalledWith("A", "c1", "2026-12", expect.anything());
    expect(r.plan).not.toBeNull();
    expect(r.kpis.find((k) => k.key === "gscClicks")).toMatchObject({ value: 300 });
    expect(readKpis.mock.calls[0][2]).toMatchObject({ currentStart: "2026-11-01", currentEnd: "2026-12-01" });
  });

  it("reads the store with the agency's tenant login, never the team reader", async () => {
    loaded = loadAll("2026-12-08");
    coverage = coverAll();
    withReader.mockClear();
    withTenantRead.mockClear();
    await getLiveClientReport("A", "c1", DEC10);
    expect(withTenantRead).toHaveBeenCalled();
    for (const c of withTenantRead.mock.calls) expect(c[0]).toBe(1);
    expect(withReader).not.toHaveBeenCalled();
  });

  it("a failing work feed leaves What we did empty and the rest intact", async () => {
    loaded = loadAll("2026-12-08");
    coverage = coverAll();
    workFails = true;
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    const r = await getLiveClientReport("A", "c1", DEC10);
    spy.mockRestore();
    expect(r.workDone).toEqual({ items: [], more: 0 });
    expect(r.live!.tiles).toHaveLength(4);
    expect(r.plan).not.toBeNull();
  });

  it("promises no date when the client has no store", async () => {
    storeOff = true;
    const r = await getLiveClientReport("A", "c1", DEC10);
    expect(r.month).toBe("2026-11");
    expect(r.liveFallback).toEqual({ startsOn: null });
  });

  it("promises no date when the loaded-through read fails", async () => {
    readLoadedThrough.mockRejectedValueOnce(new Error("boom"));
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    const r = await getLiveClientReport("A", "c1", DEC10);
    spy.mockRestore();
    expect(r.month).toBe("2026-11");
    expect(r.liveFallback).toEqual({ startsOn: null });
  });

  it("a failed tiles read is marked failed, not empty", async () => {
    loaded = loadAll("2026-12-08");
    coverage = coverAll();
    readKpis.mockRejectedValueOnce(new Error("boom"));
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    const r = await getLiveClientReport("A", "c1", DEC10);
    spy.mockRestore();
    expect(r.live).toMatchObject({ tiles: [], failed: true });
    expect(r.empty).toBe(false);
    expect(r.workDone.items).toHaveLength(1);
  });

  it("a failed notes read leaves notes empty and the rest intact", async () => {
    loaded = loadAll("2026-12-08");
    coverage = coverAll();
    notes.mockRejectedValueOnce(new Error("boom"));
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    const r = await getLiveClientReport("A", "c1", DEC10);
    spy.mockRestore();
    expect(r.notes).toEqual([]);
    expect(r.live!.tiles).toHaveLength(4);
  });

  it("Cost per lead for an LSA-only client is stale when the LSA account is", async () => {
    linked = { gsc: true, ga: true, gbp: true, lsa: true };
    loaded = [...loadAll("2026-12-09", ["gsc", "ga", "gbp"]), { kind: "lsa", through: "2026-12-02" }];
    coverage = coverAll(["gsc", "ga", "lsa", "gbp"]);
    kpiData = { ...kpiData, spend: kpi(400, 300), leads: kpi(4, 3) };
    const r = await getLiveClientReport("A", "c1", DEC10);
    const byKey = Object.fromEntries(r.live!.tiles.map((t) => [t.key, t]));
    expect(byKey.spend).toBeUndefined();
    expect(byKey.cpl).toMatchObject({ value: 100, reason: "Not updated since Dec 2" });
  });

  it("reads ranking movers for What improved but no map grid or AI visibility", async () => {
    loaded = loadAll("2026-12-08");
    coverage = coverAll();
    mapLocationsForClient.mockClear();
    readSnapshot.mockClear();
    weekly = { tracked: ["emergency plumber"], rows: [wrow(0, "emergency plumber", 15), wrow(4, "emergency plumber", 3)] };
    const r = await getLiveClientReport("A", "c1", DEC10);
    expect(r).not.toHaveProperty("rankings");
    expect(r.live!.improved.some((t) => t.includes("emergency plumber"))).toBe(true);
    expect(mapLocationsForClient).not.toHaveBeenCalled();
    expect(readSnapshot).not.toHaveBeenCalled();
  });

  it("a search averaging 3.4 is not called a top-3 entry", async () => {
    loaded = loadAll("2026-12-08");
    coverage = coverAll();
    weekly = { tracked: ["emergency plumber"], rows: [wrow(0, "emergency plumber", 8), wrow(4, "emergency plumber", 3.4)] };
    const r = await getLiveClientReport("A", "c1", DEC10);
    expect(r.live!.improved.some((t) => t.includes("emergency plumber"))).toBe(false);
  });

  it("another agency's client is not found", async () => {
    await expect(getLiveClientReport("B", "c1", DEC10)).rejects.toThrow("Report not found");
  });
});

describe("loadClientLinkReport", () => {
  const DEC10 = new Date("2026-12-10T09:00:00Z");
  const pub = (month: string): StoredReport => ({ month, status: "PUBLISHED", content: publishedContent(month), publishedAt: new Date(`${month}-28T12:00:00Z`) });

  it("with no month opens the latest published report", async () => {
    storedReports = [pub("2026-10"), pub("2026-09"), { month: "2026-11", status: "DRAFT", content: publishedContent("2026-11"), publishedAt: null }];
    const r = await loadClientLinkReport("A", "c1", undefined, DEC10);
    expect(r.month).toBe("2026-10");
    expect(r.verdict).toBe("Published verdict for 2026-10");
    expect(r.published).toMatchObject({ summary: "A good month.", periodLabel: "Oct 1–30, 2026" });
    expect(r.live).toBeNull();
    expect(r.notes).toEqual([]);
    expect(r.publishedMonths).toEqual(["2026-10", "2026-09"]);
    expect(r.client.name).toBe("Smith Plumbing");
    expect(r.months).toEqual(lastMonths(DEC10));
  });

  it("with no month and nothing published opens live", async () => {
    loaded = [{ kind: "gsc", through: "2026-12-08" }];
    const r = await loadClientLinkReport("A", "c1", undefined, DEC10);
    expect(r.published).toBeNull();
    expect(r.live).not.toBeNull();
    expect(r.publishedMonths).toEqual([]);
  });

  it("with month=now opens live", async () => {
    storedReports = [pub("2026-11")];
    loaded = [{ kind: "gsc", through: "2026-12-08" }];
    const r = await loadClientLinkReport("A", "c1", "now", DEC10);
    expect(r.published).toBeNull();
    expect(r.live).not.toBeNull();
    expect(r.month).toBe("2026-12");
    expect(r.publishedMonths).toEqual(["2026-11"]);
  });

  it("map grids: a published or past month reads that month's scan, live reads the latest", async () => {
    const g = { gridId: "g1" };
    readReportMapGrids.mockResolvedValue([g]);
    storedReports = [pub("2026-10")];
    const published = await loadClientLinkReport("A", "c1", undefined, DEC10);
    expect(published.mapGrids).toEqual([g]);
    expect(readReportMapGrids).toHaveBeenLastCalledWith("A", "c1", new Date("2026-10-31T23:59:59.999Z"));

    await loadClientLinkReport("A", "c1", "2026-09", DEC10);
    expect(readReportMapGrids).toHaveBeenLastCalledWith("A", "c1", new Date("2026-09-30T23:59:59.999Z"));

    loaded = [{ kind: "gsc", through: "2026-12-08" }];
    await loadClientLinkReport("A", "c1", "now", DEC10);
    expect(readReportMapGrids).toHaveBeenLastCalledWith("A", "c1", undefined);
  });

  it("a failed map grid read leaves the rest of the report", async () => {
    readReportMapGrids.mockRejectedValueOnce(new Error("db down"));
    storedReports = [pub("2026-10")];
    const r = await loadClientLinkReport("A", "c1", undefined, DEC10);
    expect(r.mapGrids).toEqual([]);
    expect(r.verdict).toBe("Published verdict for 2026-10");
  });

  it("with a past month that has a published report opens it", async () => {
    storedReports = [pub("2026-11"), pub("2026-09")];
    const r = await loadClientLinkReport("A", "c1", "2026-09", DEC10);
    expect(r.month).toBe("2026-09");
    expect(r.verdict).toBe("Published verdict for 2026-09");
  });

  it("a published month is served frozen: the live work readers are not consulted", async () => {
    storedReports = [pub("2026-11")];
    readWorkDone.mockClear();
    const r = await loadClientLinkReport("A", "c1", "2026-11", DEC10);
    expect(r.published).not.toBeNull();
    expect(readWorkDone).not.toHaveBeenCalled(); // the report-switch on a sub-project can't change a published month
  });

  it("with a past month without a published report uses getClientReport", async () => {
    storedReports = [pub("2026-11"), { month: "2026-10", status: "DRAFT", content: publishedContent("2026-10"), publishedAt: null }];
    const r = await loadClientLinkReport("A", "c1", "2026-10", DEC10);
    expect(r.month).toBe("2026-10");
    expect(r.published).toBeNull();
    expect(r.live).toBeNull();
    expect(r.kpis.find((k) => k.key === "gscClicks")!.value).toBe(300);
    expect(r.publishedMonths).toEqual(["2026-11"]);
  });

  it("with junk month behaves like no month", async () => {
    storedReports = [pub("2026-10")];
    for (const junk of ["junk", "2020-01", "2026-12", "<script>"]) {
      const r = await loadClientLinkReport("A", "c1", junk, DEC10);
      expect(r.month).toBe("2026-10");
      expect(r.published).not.toBeNull();
    }
  });

  it("a failing monthly-report read falls back to live, never a thrown page", async () => {
    latestPublished.mockRejectedValueOnce(new Error("boom"));
    listMonthlyReports.mockRejectedValueOnce(new Error("boom"));
    loaded = [{ kind: "gsc", through: "2026-12-08" }];
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    const r = await loadClientLinkReport("A", "c1", undefined, DEC10);
    spy.mockRestore();
    expect(r.live).not.toBeNull();
    expect(r.publishedMonths).toEqual([]);
  });

  it("another agency's client is not found, even with a published report", async () => {
    storedReports = [pub("2026-10")];
    await expect(loadClientLinkReport("B", "c1", undefined, DEC10)).rejects.toThrow("Report not found");
  });
});

describe("report questions", () => {
  const q = { customers: null, value: null, found: { pageOne: { value: 18, prev: 14 }, rating: null, traffic: null } };
  beforeEach(() => mockQuestions.mockReset().mockResolvedValue(q));

  it("a finished month reads them for its own agency and month", async () => {
    const r = await getClientReport("A", "c1", "2026-11", NOW);
    expect(r.questions).toEqual(q);
    const [ctx, win] = mockQuestions.mock.calls[0];
    expect(ctx.agencyId).toBe("A");
    expect(ctx.clientAccountId).toBe("c1");
    expect(win).toMatchObject({ currentStart: "2026-11-01", currentEnd: "2026-12-01" });
  });

  it("a failed read leaves only the questions out", async () => {
    mockQuestions.mockRejectedValue(new Error("boom"));
    const r = await getClientReport("A", "c1", "2026-11", NOW);
    expect(r.questions).toBeNull();
    expect(r.kpis.length).toBeGreaterThan(0);
  });

  it("another agency's link never reads agency A's client", async () => {
    await expect(getClientReport("B", "c1", "2026-11", NOW)).rejects.toThrow("Report not found");
    await expect(loadClientLinkReport("B", "c1", undefined, NOW)).rejects.toThrow("Report not found");
    expect(mockQuestions).not.toHaveBeenCalled();
  });
});
