const gridFindMany = jest.fn();
const tenantDb = jest.fn((_agencyId: string) => ({ mapGrid: { findMany: gridFindMany } }));
jest.mock("@/lib/tenant/db", () => ({ tenantDb: (id: string) => tenantDb(id) }));
const prismaAgencyFind = jest.fn();
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { agency: { findUnique: (...a: unknown[]) => prismaAgencyFind(...a) } } }));

import { endOfMonthUtc, readReportMapGrids } from "@/lib/map-grids/report";

const run = (ranAt: string, avgRank: number, baseline: boolean, status = "DONE") => ({
  status, error: status === "FAILED" ? "DataForSEO → 40200: Payment Required" : null, ranAt: new Date(ranAt), geometryVersion: 1, baseline, pointCount: 9,
  radiusMiles: 3, points: [[1, 2]],
  competitors: [{ placeId: "p", title: "Rival Plumbing", rating: null, reviews: null, avgRank: 3, beatsInTop3: 2 }],
  keywords: [{ keyword: "plumber", avgRank, top3: 3, ranks: [1, 2, null] }],
});
const grid = (id: string, runs: unknown[]) => ({
  id, label: "Main", businessName: "Acme", address: null, gridSize: 3, radiusMiles: 3, keywords: ["plumber"], placeId: "pl", cid: "c",
  active: true, nextRunAt: new Date("2027-01-04T00:00:00Z"), geometryVersion: 1, centerLat: 30, centerLng: -97, runs,
});

beforeEach(() => {
  jest.clearAllMocks();
  prismaAgencyFind.mockResolvedValue({ kind: "WHITE_LABEL", features: ["tool:map-grids"] });
});

it("[] when the agency has map grids off (house included), without reading grids", async () => {
  prismaAgencyFind.mockResolvedValue({ kind: "HOUSE", features: [] });
  await expect(readReportMapGrids("A", "c1")).resolves.toEqual([]);
  expect(gridFindMany).not.toHaveBeenCalled();
});

it("reads through tenantDb of the report's agency", async () => {
  gridFindMany.mockResolvedValue([]);
  await readReportMapGrids("B", "c1");
  expect(tenantDb).toHaveBeenCalledWith("B");
  expect(gridFindMany.mock.calls[0][0].where).toEqual({ clientAccountId: "c1" });
});

it("client view only: no competitors, error, cost, ids or schedule; grids without a scan are left out", async () => {
  gridFindMany.mockResolvedValue([
    grid("g1", [run("2026-11-20T00:00:00Z", 5, false), run("2026-10-01T00:00:00Z", 9, true)]),
    grid("g2", [run("2026-11-21T00:00:00Z", 0, false, "FAILED")]),
  ]);
  const views = await readReportMapGrids("A", "c1");
  expect(views.map((v) => v.gridId)).toEqual(["g1"]);
  const v = views[0];
  expect(v.competitors).toBeNull();
  expect(v.lastError).toBeNull();
  expect(v.placeId).toBeNull();
  expect(v.cid).toBeNull();
  expect(v.nextRunAt).toBeNull();
  expect(v.canRunNow).toBe(false);
  expect(v.costPerScanUsd).toBe(0);
  expect(JSON.stringify(views)).not.toMatch(/Rival Plumbing|DataForSEO/);
});

it("a past month shows that month's scan as After, the baseline as Before", async () => {
  gridFindMany.mockResolvedValue([grid("g1", [run("2026-11-20T00:00:00Z", 5, false), run("2026-10-01T00:00:00Z", 9, true)])]);
  const [oct] = await readReportMapGrids("A", "c1", endOfMonthUtc("2026-10"));
  expect(oct.keywordsView[0].latest!.avgRank).toBe(9);
  const [latest] = await readReportMapGrids("A", "c1");
  expect(latest.keywordsView[0].latest!.avgRank).toBe(5);
  expect(latest.keywordsView[0].before!.avgRank).toBe(9);
});

it("endOfMonthUtc is the month's last instant", () => {
  expect(endOfMonthUtc("2026-11").toISOString()).toBe("2026-11-30T23:59:59.999Z");
  expect(endOfMonthUtc("2026-12").toISOString()).toBe("2026-12-31T23:59:59.999Z");
});
