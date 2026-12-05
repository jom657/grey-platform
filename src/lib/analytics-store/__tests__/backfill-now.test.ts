// The analytics:backfill command's logic (runBackfillsNow), LSA's own backfill
// progress (it shares the Ads account's source), and the "just linked" kick.
// Database, fetcher and disk check are mocked.
const sources = [
  { analyticsKey: 3, service: "GOOGLE_ADS", timeZone: "UTC", client: "c1", name: "Believe Plumbing" },
  { analyticsKey: 4, service: "GOOGLE_GBP", timeZone: "UTC", client: "c1", name: "Believe Plumbing" },
  { analyticsKey: 7, service: "GOOGLE_GA", timeZone: "UTC", client: "c2", name: "Other Co" },
];
const findMany = jest.fn(async () =>
  sources.map((s) => ({
    analyticsKey: s.analyticsKey,
    service: s.service,
    timeZone: s.timeZone,
    active: true,
    createdAt: new Date("2026-12-01T00:00:00Z"),
    dataSource: {
      clientAccount: {
        id: s.client,
        agencyId: "a1",
        businessName: s.name,
        agency: { kind: "AGENCY", features: ["tool:analytics"] },
      },
    },
  })),
);
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { clientDataSourceId: { findMany } } }));

// Watermarks per source (shared by ads + lsa) and LSA's own successful runs.
let watermarks: Record<number, string | null> = {};
let lsaRuns: Record<number, string> = {};
const query = jest.fn(async (sql: string, params: unknown[]) => {
  if (sql.includes("source_watermark")) {
    const ids = (params[0] as number[] | undefined) ?? Object.keys(watermarks).map(Number);
    return {
      rows: ids
        .filter((id) => id in watermarks)
        .map((id) => ({ source_id: id, loaded_through: null, backfilled_from: watermarks[id], last_error: null, last_attempt_at: null })),
    };
  }
  if (sql.includes("fetch_run")) {
    const ids = params[0] as number[];
    return { rows: ids.filter((id) => id in lsaRuns).map((id) => ({ source_id: id, oldest: lsaRuns[id] })) };
  }
  return { rows: [] };
});
jest.mock("../db", () => ({
  withWriter: (fn: (q: { query: typeof query }) => unknown) => fn({ query }),
  withReader: (fn: (q: { query: typeof query }) => unknown) => fn({ query }),
}));
let diskRed = false;
jest.mock("../maintenance", () => ({ diskCheck: async () => ({ red: diskRed, detail: "db 60 GB" }) }));
const runFetchJob = jest.fn();
jest.mock("../fetch-worker", () => ({ runFetchJob: (...a: unknown[]) => runFetchJob(...a) }));
jest.mock("@/lib/platform/outbound", () => ({ getOutboundMode: () => "off" }));
jest.mock("@/lib/platform/heartbeat", () => ({ heartbeat: jest.fn() }));
jest.mock("@/lib/scheduler-heartbeat", () => ({ recordBeat: jest.fn() }));
const schedule = jest.fn();
jest.mock("node-cron", () => ({ __esModule: true, default: { schedule: (...a: unknown[]) => schedule(...a) } }));

import { __resetAnalyticsJobsForTests, backfillCandidates, runBackfillsNow, startAnalyticsJobs } from "../jobs";
import { backfillNewSources, backfillStatusFor, publishBackfillSnapshot } from "../backfill-kick";

const NOW = new Date("2026-12-05T10:00:00Z"); // target: 90 days before Dec 5 = Sep 6
const keys = (jobs: { key: string }[]) => jobs.map((j) => j.key).sort();

beforeEach(() => {
  jest.clearAllMocks();
  watermarks = {};
  lsaRuns = {};
  diskRed = false;
  __resetAnalyticsJobsForTests();
});

describe("backfillCandidates", () => {
  it("every linked source and fetcher without 90 days, LSA and Business Profile included", async () => {
    expect(keys(await backfillCandidates(NOW))).toEqual(["3-ads", "3-lsa", "4-gbp", "7-ga4"]);
  });

  it("LSA keeps its own progress: Ads reaching back doesn't finish it", async () => {
    watermarks = { 3: "2026-09-01", 4: "2026-09-01", 7: "2026-09-01" };
    expect(keys(await backfillCandidates(NOW))).toEqual(["3-lsa"]);
    lsaRuns = { 3: "2026-09-05" };
    expect(await backfillCandidates(NOW)).toEqual([]);
  });

  it("only one client's sources with clientAccountId", async () => {
    expect(keys(await backfillCandidates(NOW, { clientAccountId: "c2" }))).toEqual(["7-ga4"]);
  });
});

describe("runBackfillsNow (the analytics:backfill command)", () => {
  it("loads each source back to 90 days and reports per window; re-running finds nothing to do", async () => {
    watermarks = { 4: "2026-09-05", 7: "2026-09-05" };
    lsaRuns = {};
    runFetchJob.mockImplementation(async (data: { sourceId: number; fetcher: string; from: string }) => {
      if (data.fetcher === "lsa") lsaRuns[data.sourceId] = data.from;
      else watermarks[data.sourceId] = data.from;
      return { status: "loaded", rows: 5 };
    });
    const lines: string[] = [];
    const r = await runBackfillsNow({ now: NOW, log: (l) => lines.push(l) });
    expect(r).toEqual({ jobs: 2, loaded: 2, failed: 0 });
    // Three 30-day windows each (Ads and LSA fetch a range in one request), newest first, ending yesterday.
    expect(runFetchJob.mock.calls.map((c) => [c[0].fetcher, c[0].from, c[0].to, c[0].runKind])).toEqual([
      ["ads", "2026-11-05", "2026-12-04", "backfill"],
      ["ads", "2026-10-06", "2026-11-04", "backfill"],
      ["ads", "2026-09-06", "2026-10-05", "backfill"],
      ["lsa", "2026-11-05", "2026-12-04", "backfill"],
      ["lsa", "2026-10-06", "2026-11-04", "backfill"],
      ["lsa", "2026-09-06", "2026-10-05", "backfill"],
    ]);
    expect(lines[0]).toContain("Believe Plumbing");
    expect(lines.some((l) => /loaded 5 rows/.test(l))).toBe(true);
    // Everything now reaches back far enough.
    runFetchJob.mockClear();
    expect((await runBackfillsNow({ now: NOW, log: () => {} })).jobs).toBe(0);
    expect(runFetchJob).not.toHaveBeenCalled();
  });

  it("a failing source is reported and counted, the others still run", async () => {
    watermarks = { 4: "2026-09-05", 7: "2026-09-05" };
    runFetchJob.mockImplementation(async (data: { fetcher: string; sourceId: number; from: string }) => {
      if (data.fetcher === "ads") return { status: "skipped", reason: "login broken" };
      lsaRuns[data.sourceId] = data.from;
      return { status: "loaded", rows: 1 };
    });
    const lines: string[] = [];
    const r = await runBackfillsNow({ now: NOW, log: (l) => lines.push(l) });
    expect(r).toEqual({ jobs: 2, loaded: 1, failed: 1 });
    expect(lines.some((l) => l.includes("skipped: login broken"))).toBe(true);
  });

  it("a source that loads but doesn't move back waits an hour instead of looping", async () => {
    watermarks = { 4: "2026-09-05", 7: "2026-09-05" };
    runFetchJob.mockResolvedValue({ status: "loaded", rows: 0 }); // nothing moves
    await runBackfillsNow({ now: NOW, log: () => {} });
    expect(await backfillCandidates(NOW)).toEqual([]);
  });

  it("fetches nothing while the disk check is red", async () => {
    diskRed = true;
    const lines: string[] = [];
    expect(await runBackfillsNow({ now: NOW, log: (l) => lines.push(l) })).toEqual({ jobs: 0, loaded: 0, failed: 0 });
    expect(runFetchJob).not.toHaveBeenCalled();
    expect(lines[0]).toMatch(/disk check is red/);
  });
});

describe("the queue the Data sources card shows", () => {
  it("per source: loading if any of its fetchers is, else its first place in line", () => {
    publishBackfillSnapshot(["3-ads"], ["7-ga4", "3-lsa", "4-gbp"]);
    const m = backfillStatusFor([3, 4, 7, 99]);
    expect(m.get(3)).toEqual({ state: "running" });
    expect(m.get(7)).toEqual({ state: "queued", position: 1 });
    expect(m.get(4)).toEqual({ state: "queued", position: 3 });
    expect(m.has(99)).toBe(false);
  });

  it("nothing when backfills don't run in this process", () => {
    publishBackfillSnapshot(["3-ads"], []);
    __resetAnalyticsJobsForTests(); // clears the kick and the snapshot
    expect(backfillStatusFor([3]).size).toBe(0);
  });

  it("takes turns between agencies", async () => {
    const extra = [
      { analyticsKey: 10, service: "GOOGLE_GA", timeZone: "UTC", client: "d1", name: "B one", agency: "b" },
      { analyticsKey: 11, service: "GOOGLE_GA", timeZone: "UTC", client: "d2", name: "B two", agency: "b" },
    ];
    findMany.mockImplementationOnce(async () =>
      [...sources.map((s) => ({ ...s, agency: "a1" })), ...extra].map((s) => ({
        analyticsKey: s.analyticsKey,
        service: s.service,
        timeZone: s.timeZone,
        active: true,
        createdAt: new Date("2026-12-01T00:00:00Z"),
        dataSource: {
          clientAccount: { id: s.client, agencyId: s.agency, businessName: s.name, agency: { kind: "AGENCY", features: ["tool:analytics"] } },
        },
      })),
    );
    expect((await backfillCandidates(NOW)).map((j) => j.key)).toEqual(["3-ads", "10-ga4", "3-lsa", "11-ga4", "4-gbp", "7-ga4"]);
  });
});

describe("backfill-only mode and the link kick", () => {
  it("does nothing before backfills run in this process", () => {
    backfillNewSources();
    expect(findMany).not.toHaveBeenCalled();
  });

  it("ANALYTICS_FETCH=backfill schedules only the backfill tick (no nightly plan, no freshness check), and a link starts one now", async () => {
    runFetchJob.mockResolvedValue({ status: "loaded", rows: 0 });
    await startAnalyticsJobs({ mode: "backfill-only" });
    expect(schedule).toHaveBeenCalledTimes(1);
    expect(schedule.mock.calls[0][0]).toBe("*/10 * * * *");
    findMany.mockClear();
    backfillNewSources();
    await new Promise((r) => setTimeout(r, 0));
    expect(findMany).toHaveBeenCalled();
  });
});
