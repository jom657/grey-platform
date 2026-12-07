const requireAccess = jest.fn();
jest.mock("@/lib/project-analytics/access", () => ({ requireProjectAnalyticsAccess: requireAccess }));
const gridFindFirst = jest.fn();
const gridCount = jest.fn();
const gridCreate = jest.fn();
const gridUpdate = jest.fn();
const gridDelete = jest.fn();
const linkFindMany = jest.fn();
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    mapGrid: { findFirst: gridFindFirst, count: gridCount, create: gridCreate, update: gridUpdate, delete: gridDelete },
    gbpLocationLink: { findMany: linkFindMany },
  },
}));
const clientHasFeature = jest.fn();
jest.mock("@/lib/agencies/features", () => ({ clientHasFeature }));
const isConfigured = jest.fn();
jest.mock("@/lib/dataforseo/client", () => ({ isDataForSeoConfigured: isConfigured }));
const locateBusiness = jest.fn();
jest.mock("@/lib/dataforseo/maps", () => ({ locateBusiness }));
const getClientGbpLocations = jest.fn();
jest.mock("@/lib/gbp/linkage", () => ({ getClientGbpLocations }));
const listClientMapGrids = jest.fn();
jest.mock("@/lib/map-grids/read", () => ({ listClientMapGrids }));
const startMapGridRun = jest.fn();
const executeMapGridRun = jest.fn();
jest.mock("@/lib/map-grids/runner", () => ({ startMapGridRun, executeMapGridRun }));
const revalidatePath = jest.fn();
jest.mock("next/cache", () => ({ revalidatePath }));
const after = jest.fn();
jest.mock("next/server", () => ({ after }));

import {
  deleteProjectMapGrid,
  getProjectMapGrids,
  locateProjectMapGridBusiness,
  runProjectMapGridNow,
  saveProjectMapGrid,
  setProjectMapGridActive,
} from "../map-grids";
import { LOCATE_HOURLY_CAP, resetLocateLimitForTests } from "@/lib/map-grids/locate-limit";

const input = {
  label: "Main",
  businessName: "Acme",
  address: null,
  placeId: "p1",
  cid: null,
  centerLat: 30,
  centerLng: -97,
  gridSize: 7 as const,
  radiusMiles: 3,
  keywords: ["plumber", "Plumber ", "drain"],
};

const team = { userId: "u1", role: "MANAGER", isClient: false, clientAccountId: "c1" };

const view = {
  gridId: "g1", label: "Main", businessName: "Acme", address: null, placeId: "p1", cid: "c9",
  centerLat: 30, centerLng: -97, gridSize: 7, radiusMiles: 3, keywords: ["plumber"], active: true,
  nextRunAt: "2026-12-20T00:00:00.000Z", running: false,
  lastError: "DataForSEO /v3/serp/google/maps/live/advanced → 40200: Payment Required",
  canRunNow: true, runNowBlockedReason: null, costPerScanUsd: 0.098, points: [], keywordsView: [],
  competitors: [{ title: "Rival", rating: 4, reviews: 9, avgRank: 3, beatsInTop3: 4 }],
};

beforeEach(() => {
  jest.resetAllMocks();
  resetLocateLimitForTests();
  requireAccess.mockResolvedValue(team);
  clientHasFeature.mockResolvedValue(true);
  isConfigured.mockReturnValue(true);
});

describe("writes are refused", () => {
  const calls: [string, () => Promise<unknown>][] = [
    ["locate", () => locateProjectMapGridBusiness("p", { query: "x" })],
    ["save", () => saveProjectMapGrid("p", input)],
    ["setActive", () => setProjectMapGridActive("p", "g1", false)],
    ["delete", () => deleteProjectMapGrid("p", "g1")],
    ["run", () => runProjectMapGridNow("p", "g1")],
  ];

  it.each(calls)("%s: a CLIENT user", async (_n, fn) => {
    requireAccess.mockResolvedValue({ ...team, isClient: true, role: "CLIENT" });
    await expect(fn()).resolves.toEqual({ ok: false, error: "Forbidden" });
    expect(gridCreate).not.toHaveBeenCalled();
    expect(startMapGridRun).not.toHaveBeenCalled();
  });

  it.each(calls)("%s: feature off (agency without it, or house without the key)", async (_n, fn) => {
    clientHasFeature.mockResolvedValue(false);
    await expect(fn()).resolves.toEqual({ ok: false, error: "Map rank grids aren't turned on for this agency" });
    expect(gridCreate).not.toHaveBeenCalled();
    expect(startMapGridRun).not.toHaveBeenCalled();
  });

  it.each(calls)("%s: project without a client", async (_n, fn) => {
    requireAccess.mockResolvedValue({ ...team, clientAccountId: null });
    await expect(fn()).resolves.toEqual({ ok: false, error: "This project has no client" });
  });
});

describe("saveProjectMapGrid", () => {
  it("refuses the 4th grid", async () => {
    gridCount.mockResolvedValue(3);
    await expect(saveProjectMapGrid("p", input)).resolves.toEqual({
      ok: false,
      error: "A client can have up to 3 map grids",
    });
    expect(gridCreate).not.toHaveBeenCalled();
  });

  it("creates with deduped keywords, the client and the user", async () => {
    gridCount.mockResolvedValue(0);
    gridCreate.mockResolvedValue({ id: "g9" });
    await expect(saveProjectMapGrid("p1", input)).resolves.toEqual({ ok: true, gridId: "g9" });
    expect(gridCreate.mock.calls[0][0].data).toMatchObject({
      clientAccountId: "c1",
      createdById: "u1",
      keywords: ["plumber", "drain"],
    });
    expect(revalidatePath).toHaveBeenCalledWith("/projects/p1");
  });

  it.each([
    ["6 keywords", { keywords: ["a", "b", "c", "d", "e", "f"] }],
    ["grid size 9", { gridSize: 9 }],
    ["radius 12", { radiusMiles: 12 }],
    ["no keywords", { keywords: [" "] }],
    ["latitude 91", { centerLat: 91 }],
  ])("rejects %s", async (_n, patch) => {
    const r = await saveProjectMapGrid("p", { ...input, ...patch } as never);
    expect(r.ok).toBe(false);
    expect(gridCount).not.toHaveBeenCalled();
    expect(gridCreate).not.toHaveBeenCalled();
  });

  it("a grid of another client is 'Grid not found'", async () => {
    gridFindFirst.mockResolvedValue(null);
    await expect(saveProjectMapGrid("p", input, "other")).resolves.toEqual({ ok: false, error: "Grid not found" });
    expect(gridFindFirst.mock.calls[0][0].where).toEqual({ id: "other", clientAccountId: "c1" });
    expect(gridUpdate).not.toHaveBeenCalled();
  });

  const existing = { id: "g1", centerLat: 30, centerLng: -97, gridSize: 7, radiusMiles: 3, geometryVersion: 2 };

  it("a geometry edit bumps geometryVersion and re-activates", async () => {
    gridFindFirst.mockResolvedValue(existing);
    await saveProjectMapGrid("p", { ...input, radiusMiles: 5 }, "g1");
    expect(gridUpdate.mock.calls[0][0].data).toMatchObject({ geometryVersion: 3, active: true, radiusMiles: 5 });
  });

  it("editing a paused grid clears nextRunAt; editing an active one leaves it", async () => {
    gridFindFirst.mockResolvedValue({ ...existing, active: false });
    await saveProjectMapGrid("p", input, "g1");
    expect(gridUpdate.mock.calls[0][0].data).toMatchObject({ active: true, nextRunAt: null });
    gridUpdate.mockClear();
    gridFindFirst.mockResolvedValue({ ...existing, active: true });
    await saveProjectMapGrid("p", input, "g1");
    expect(gridUpdate.mock.calls[0][0].data).not.toHaveProperty("nextRunAt");
  });

  it("a geometry edit of an active grid clears nextRunAt, so the next daily sweep scans it", async () => {
    gridFindFirst.mockResolvedValue({ ...existing, active: true });
    await saveProjectMapGrid("p", { ...input, centerLat: 31 }, "g1");
    expect(gridUpdate.mock.calls[0][0].data).toMatchObject({ nextRunAt: null, geometryVersion: 3 });
  });

  it("a keyword-only edit keeps geometryVersion", async () => {
    gridFindFirst.mockResolvedValue(existing);
    await saveProjectMapGrid("p", { ...input, keywords: ["roofer"] }, "g1");
    const data = gridUpdate.mock.calls[0][0].data;
    expect(data).not.toHaveProperty("geometryVersion");
    expect(data).toMatchObject({ keywords: ["roofer"], active: true });
  });
});

describe("pause, delete", () => {
  it("another client's grid is 'Grid not found'", async () => {
    gridFindFirst.mockResolvedValue(null);
    await expect(setProjectMapGridActive("p", "g1", false)).resolves.toEqual({ ok: false, error: "Grid not found" });
    await expect(deleteProjectMapGrid("p", "g1")).resolves.toEqual({ ok: false, error: "Grid not found" });
    expect(gridDelete).not.toHaveBeenCalled();
  });

  it("deletes an owned grid", async () => {
    gridFindFirst.mockResolvedValue({ id: "g1" });
    await expect(deleteProjectMapGrid("p", "g1")).resolves.toEqual({ ok: true });
    expect(gridDelete).toHaveBeenCalledWith({ where: { id: "g1" } });
  });
});

describe("locate", () => {
  it("refuses when DataForSEO isn't configured", async () => {
    isConfigured.mockReturnValue(false);
    await expect(locateProjectMapGridBusiness("p", { query: "Acme Austin" })).resolves.toEqual({
      ok: false,
      error: "Map grid scans aren't set up on this server",
    });
    expect(locateBusiness).not.toHaveBeenCalled();
  });

  it.each([[{}], [{ query: "ab" }], [{ query: "   " }], [{ query: "x".repeat(201) }], [{ placeId: "p".repeat(201) }]])(
    "bad input %j never reaches locateBusiness",
    async (bad) => {
      const r = await locateProjectMapGridBusiness("p", bad);
      expect(r.ok).toBe(false);
      expect(locateBusiness).not.toHaveBeenCalled();
    },
  );

  it("returns the business, or 'No business found'", async () => {
    const business = { title: "Acme", address: null, lat: 1, lng: 2, placeId: "p", cid: null };
    locateBusiness.mockResolvedValueOnce(business);
    await expect(locateProjectMapGridBusiness("p", { query: "Acme, Austin" })).resolves.toEqual({ ok: true, business });
    locateBusiness.mockResolvedValueOnce(null);
    await expect(locateProjectMapGridBusiness("p", { query: "zzz" })).resolves.toEqual({
      ok: false,
      error: "No business found",
    });
  });

  it("refuses past the hourly cap per client without a paid call", async () => {
    locateBusiness.mockResolvedValue(null);
    for (let i = 0; i < LOCATE_HOURLY_CAP; i++) await locateProjectMapGridBusiness("p", { query: "Acme" });
    expect(locateBusiness).toHaveBeenCalledTimes(LOCATE_HOURLY_CAP);
    const r = await locateProjectMapGridBusiness("p", { query: "Acme" });
    expect(r).toEqual({ ok: false, error: expect.stringMatching(/^Too many business searches for this client/) });
    expect(locateBusiness).toHaveBeenCalledTimes(LOCATE_HOURLY_CAP);
  });
});

describe("runProjectMapGridNow", () => {
  it("returns the start error unchanged and schedules nothing", async () => {
    gridFindFirst.mockResolvedValue({ id: "g1" });
    startMapGridRun.mockResolvedValue({ ok: false, error: "You can run this again after Dec 8, 9:00 AM UTC" });
    await expect(runProjectMapGridNow("p", "g1")).resolves.toEqual({
      ok: false,
      error: "You can run this again after Dec 8, 9:00 AM UTC",
    });
    expect(after).not.toHaveBeenCalled();
  });

  it("schedules executeMapGridRun after a successful start", async () => {
    gridFindFirst.mockResolvedValue({ id: "g1" });
    startMapGridRun.mockResolvedValue({ ok: true, runId: "r1" });
    await expect(runProjectMapGridNow("p", "g1")).resolves.toEqual({ ok: true });
    expect(startMapGridRun).toHaveBeenCalledWith("g1", "u1");
    expect(after).toHaveBeenCalledTimes(1);
    await after.mock.calls[0][0]();
    expect(executeMapGridRun).toHaveBeenCalledWith("r1");
  });

  it("refuses another client's grid without starting a run", async () => {
    gridFindFirst.mockResolvedValue(null);
    await expect(runProjectMapGridNow("p", "g1")).resolves.toEqual({ ok: false, error: "Grid not found" });
    expect(startMapGridRun).not.toHaveBeenCalled();
  });
});

describe("getProjectMapGrids", () => {
  it("is disabled without the feature or a client", async () => {
    clientHasFeature.mockResolvedValue(false);
    await expect(getProjectMapGrids("p")).resolves.toMatchObject({ enabled: false, canEdit: false, grids: [] });
    requireAccess.mockResolvedValue({ ...team, clientAccountId: null });
    await expect(getProjectMapGrids("p")).resolves.toMatchObject({ enabled: false });
  });

  it("gives CLIENT users grids without competitors and no editing", async () => {
    requireAccess.mockResolvedValue({ ...team, isClient: true, role: "CLIENT" });
    listClientMapGrids.mockResolvedValue([]);
    const r = await getProjectMapGrids("p");
    expect(listClientMapGrids).toHaveBeenCalledWith("c1", { includeCompetitors: false });
    expect(r).toMatchObject({ enabled: true, canEdit: false, gbpLocations: [] });
    expect(linkFindMany).not.toHaveBeenCalled();
  });

  it("blanks errors, cost, ids, schedule and Run now for CLIENT users", async () => {
    requireAccess.mockResolvedValue({ ...team, isClient: true, role: "CLIENT" });
    clientHasFeature.mockResolvedValue(true);
    listClientMapGrids.mockResolvedValue([view]);
    const r = await getProjectMapGrids("p");
    expect(r.grids[0]).toMatchObject({
      label: "Main", placeId: null, cid: null, nextRunAt: null, running: false, lastError: null,
      canRunNow: false, runNowBlockedReason: null, costPerScanUsd: 0, competitors: null,
    });
    expect(JSON.stringify(r)).not.toMatch(/DataForSEO/);
  });

  it("team keeps the raw scan error", async () => {
    clientHasFeature.mockResolvedValue(true);
    listClientMapGrids.mockResolvedValue([view]);
    linkFindMany.mockResolvedValue([]);
    const r = await getProjectMapGrids("p");
    expect(listClientMapGrids).toHaveBeenCalledWith("c1", { includeCompetitors: true, rawErrors: true });
    expect(r.grids[0].lastError).toBe(view.lastError);
  });

  it("team: competitors, and GBP locations enriched with place ids (errors ignored)", async () => {
    listClientMapGrids.mockResolvedValue([]);
    linkFindMany.mockResolvedValue([{ locationName: "accounts/1/locations/2", title: "Acme", address: "1 Main" }]);
    getClientGbpLocations.mockResolvedValue([{ name: "accounts/1/locations/2", title: "Acme", address: null, placeId: "pid" }]);
    let r = await getProjectMapGrids("p");
    expect(listClientMapGrids).toHaveBeenCalledWith("c1", { includeCompetitors: true, rawErrors: true });
    expect(r.canEdit).toBe(true);
    expect(r.gbpLocations).toEqual([{ name: "accounts/1/locations/2", title: "Acme", address: "1 Main", placeId: "pid" }]);

    getClientGbpLocations.mockRejectedValue(new Error("boom"));
    r = await getProjectMapGrids("p");
    expect(r.gbpLocations[0].placeId).toBeNull();
  });
});
