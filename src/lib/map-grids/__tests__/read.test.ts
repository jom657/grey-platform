const mockPrisma = {
  clientAccount: { findUnique: jest.fn() },
  mapGrid: { findMany: jest.fn() },
};
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: mockPrisma }));

import { buildMapGridView, listClientMapGrids, type ViewGrid, type ViewRun } from "../read";

const NOW = new Date("2026-12-10T12:00:00Z");
const grid = (o: Partial<ViewGrid> = {}): ViewGrid => ({
  id: "g1", label: "Main", businessName: "Acme", address: null, gridSize: 3, radiusMiles: 3,
  keywords: ["plumber"], active: true, nextRunAt: null, geometryVersion: 2,
  placeId: "p1", cid: null, centerLat: 30, centerLng: -97, ...o,
});
const kw = (keyword: string, top3: number, ranks: (number | null)[] = [1, 2, null]) => ({ keyword, avgRank: 5, top3, ranks });
const run = (o: Partial<ViewRun> & { ranAt: Date }): ViewRun => ({
  status: "DONE", error: null, geometryVersion: 2, baseline: false, pointCount: 9,
  points: [[1, 2]], competitors: [{ placeId: "p", title: "Rival", rating: 4, reviews: 9, avgRank: 3, beatsInTop3: 4 }],
  keywords: [kw("plumber", 3)], ...o,
});
const days = (n: number) => new Date(NOW.getTime() - n * 86_400_000);
const opts = { includeCompetitors: true, now: NOW };

describe("buildMapGridView", () => {
  it("latest = newest DONE of the current geometry; before = its baseline", () => {
    const runs = [
      run({ ranAt: days(2), keywords: [kw("plumber", 5)] }),
      run({ ranAt: days(40), geometryVersion: 1, baseline: true }),
      run({ ranAt: days(35), baseline: true, keywords: [kw("plumber", 1)] }),
    ];
    const v = buildMapGridView(grid(), runs, opts).keywordsView[0];
    expect(v.latest).toMatchObject({ top3: 5, solv: 55.6 });
    expect(v.before).toMatchObject({ top3: 1, ranAt: days(35).toISOString() });
  });

  it("before is null when the baseline is the latest run", () => {
    const v = buildMapGridView(grid(), [run({ ranAt: days(2), baseline: true })], opts).keywordsView[0];
    expect(v.latest).not.toBeNull();
    expect(v.before).toBeNull();
  });

  it("a keyword missing from the baseline uses the first DONE run that has it", () => {
    const g = grid({ keywords: ["plumber", "drain"] });
    const runs = [
      run({ ranAt: days(2), keywords: [kw("plumber", 3), kw("drain", 4)] }),
      run({ ranAt: days(10), keywords: [kw("plumber", 3), kw("drain", 2)] }),
      run({ ranAt: days(20), keywords: [kw("plumber", 3), kw("drain", 1)] }),
      run({ ranAt: days(35), baseline: true, keywords: [kw("plumber", 1)] }),
    ];
    const view = buildMapGridView(g, runs, opts).keywordsView;
    expect(view[1].before).toMatchObject({ top3: 1, ranAt: days(20).toISOString() });
    expect(view[0].before!.ranAt).toBe(days(35).toISOString());
  });

  it("drops keywords no longer on the grid", () => {
    const runs = [run({ ranAt: days(2), keywords: [kw("plumber", 3), kw("old", 1)] })];
    expect(buildMapGridView(grid(), runs, opts).keywordsView.map((k) => k.keyword)).toEqual(["plumber"]);
  });

  it("until ignores later runs", () => {
    const runs = [run({ ranAt: days(2), keywords: [kw("plumber", 9)] }), run({ ranAt: days(20), keywords: [kw("plumber", 2)] })];
    const v = buildMapGridView(grid(), runs, { ...opts, until: days(10) }).keywordsView[0];
    expect(v.latest!.top3).toBe(2);
  });

  it("until uses the geometry of the newest DONE scan up to then, and its grid size", () => {
    const runs = [
      run({ ranAt: days(2), geometryVersion: 2, baseline: true, gridSize: 3, keywords: [kw("plumber", 9)] }),
      run({ ranAt: days(20), geometryVersion: 1, gridSize: 5, keywords: [kw("plumber", 4)] }),
      run({ ranAt: days(30), geometryVersion: 1, baseline: true, gridSize: 5, keywords: [kw("plumber", 1)] }),
    ];
    const old = buildMapGridView(grid(), runs, { ...opts, until: days(10) });
    expect(old.gridSize).toBe(5);
    expect(old.keywordsView[0].latest!.top3).toBe(4);
    expect(old.keywordsView[0].before).toMatchObject({ top3: 1, ranAt: days(30).toISOString() });
    // Without until: the grid's current geometry only.
    const current = buildMapGridView(grid(), runs, opts);
    expect(current.gridSize).toBe(3);
    expect(current.keywordsView[0]).toMatchObject({ latest: { top3: 9 }, before: null });
  });

  it("running for a live RUNNING run; a stale one is 'Scan timed out'", () => {
    const live = buildMapGridView(grid(), [run({ status: "RUNNING", ranAt: days(0) })], opts);
    expect(live).toMatchObject({ running: true, canRunNow: false, runNowBlockedReason: "A scan is already running", lastError: null });
    const stale = buildMapGridView(grid(), [run({ status: "RUNNING", ranAt: new Date(NOW.getTime() - 3_600_000) })], opts);
    expect(stale).toMatchObject({ running: false, lastError: "Scan timed out" });
  });

  it("lastError from a FAILED newest run; pause message when inactive", () => {
    const runs = [run({ status: "FAILED", error: "Boom", ranAt: days(1) })];
    expect(buildMapGridView(grid(), runs, opts).lastError).toBe("Boom");
    const paused = buildMapGridView(grid({ active: false }), runs, opts);
    expect(paused.lastError).toBe("Paused after two failed scans: Boom");
    expect(paused).toMatchObject({ canRunNow: false, runNowBlockedReason: "Resume the grid to run it" });
  });

  it("paused by a person has no error", () => {
    const v = buildMapGridView(grid({ active: false }), [run({ ranAt: days(5) })], opts);
    expect(v.lastError).toBeNull();
  });

  it("blocks Run now inside 24 h, allows after", () => {
    const blocked = buildMapGridView(grid(), [run({ ranAt: new Date(NOW.getTime() - 3_600_000) })], opts);
    expect(blocked.canRunNow).toBe(false);
    expect(blocked.runNowBlockedReason).toMatch(/after/);
    expect(buildMapGridView(grid(), [run({ ranAt: days(2) })], opts)).toMatchObject({ canRunNow: true, runNowBlockedReason: null });
  });

  it("competitors null unless included, placeId dropped; points from latest; cost", () => {
    const runs = [run({ ranAt: days(2), points: [[5, 6]] })];
    expect(buildMapGridView(grid(), runs, { ...opts, includeCompetitors: false }).competitors).toBeNull();
    const v = buildMapGridView(grid(), runs, opts);
    expect(v.competitors).toEqual([{ title: "Rival", rating: 4, reviews: 9, avgRank: 3, beatsInTop3: 4 }]);
    expect(v.points).toEqual([[5, 6]]);
    expect(v.costPerScanUsd).toBe(0.018);
  });
});

describe("listClientMapGrids", () => {
  beforeEach(() => jest.clearAllMocks());
  const dbGrid = () => ({ ...grid(), runs: [run({ ranAt: days(2) })] });

  it("[] for a HOUSE client without the key, views once it is on", async () => {
    mockPrisma.clientAccount.findUnique.mockResolvedValueOnce({ agency: { kind: "HOUSE", features: [] } });
    await expect(listClientMapGrids("c1", { includeCompetitors: false })).resolves.toEqual([]);
    expect(mockPrisma.mapGrid.findMany).not.toHaveBeenCalled();

    mockPrisma.clientAccount.findUnique.mockResolvedValueOnce({ agency: { kind: "HOUSE", features: ["tool:map-grids"] } });
    mockPrisma.mapGrid.findMany.mockResolvedValueOnce([dbGrid()]);
    const views = await listClientMapGrids("c1", { includeCompetitors: false });
    expect(views).toHaveLength(1);
    expect(views[0].competitors).toBeNull();
  });
});
