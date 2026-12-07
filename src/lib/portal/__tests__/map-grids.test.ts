const clientFindFirst = jest.fn();
const gridFindMany = jest.fn();
jest.mock("@/lib/tenant/db", () => ({
  tenantDb: jest.fn(() => ({ clientAccount: { findFirst: clientFindFirst }, mapGrid: { findMany: gridFindMany } })),
}));
const prismaAgencyFind = jest.fn();
const prismaMock = { agency: { findUnique: prismaAgencyFind } };
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: prismaMock }));

import { getPortalMapGrids } from "@/lib/portal/map-grids";

beforeEach(() => jest.clearAllMocks());

it("returns null for another agency's client", async () => {
  clientFindFirst.mockResolvedValue(null);
  await expect(getPortalMapGrids("B", "clientOfA")).resolves.toBeNull();
  expect(gridFindMany).not.toHaveBeenCalled();
  expect(prismaAgencyFind).not.toHaveBeenCalled();
});

it("[] when the feature is off", async () => {
  clientFindFirst.mockResolvedValue({ id: "c1" });
  prismaAgencyFind.mockResolvedValue({ kind: "WHITE_LABEL", features: [] });
  await expect(getPortalMapGrids("B", "c1")).resolves.toEqual([]);
  expect(gridFindMany).not.toHaveBeenCalled();
});

it("reads grids through tenantDb with competitors for agency staff", async () => {
  clientFindFirst.mockResolvedValue({ id: "c1" });
  prismaAgencyFind.mockResolvedValue({ kind: "WHITE_LABEL", features: ["tool:map-grids"] });
  gridFindMany.mockResolvedValue([
    {
      id: "g1", label: "Main", businessName: "Acme", address: null, gridSize: 3, radiusMiles: 3, keywords: ["plumber"],
      active: true, nextRunAt: null, geometryVersion: 1,
      runs: [{
        status: "DONE", error: null, ranAt: new Date("2026-11-01T00:00:00Z"), geometryVersion: 1, baseline: true, pointCount: 9,
        points: [[1, 2]], competitors: [{ placeId: "p", title: "Rival", rating: null, reviews: null, avgRank: 3, beatsInTop3: 2 }],
        keywords: [{ keyword: "plumber", avgRank: 4, top3: 3, ranks: [1, 2, null] }],
      }],
    },
  ]);
  const views = await getPortalMapGrids("B", "c1");
  expect(views).toHaveLength(1);
  expect(views![0].competitors).toHaveLength(1);
  expect(views![0].keywordsView[0].latest!.top3).toBe(3);
});

it("never shows the provider's error text to agency staff", async () => {
  clientFindFirst.mockResolvedValue({ id: "c1" });
  prismaAgencyFind.mockResolvedValue({ kind: "WHITE_LABEL", features: ["tool:map-grids"] });
  gridFindMany.mockResolvedValue([
    {
      id: "g1", label: "Main", businessName: "Acme", address: null, gridSize: 3, radiusMiles: 3, keywords: ["plumber"],
      active: true, nextRunAt: null, geometryVersion: 1,
      runs: [{
        status: "FAILED", error: "DataForSEO /v3/serp/google/maps/live/advanced → 40200: Payment Required",
        ranAt: new Date(Date.now() - 3_600_000), geometryVersion: 1, baseline: false, pointCount: 9,
        points: [], competitors: [], keywords: [],
      }],
    },
  ]);
  const views = await getPortalMapGrids("B", "c1");
  expect(views![0].lastError).toBeTruthy();
  expect(views![0].lastError).not.toMatch(/DataForSEO/);
  expect(JSON.stringify(views)).not.toMatch(/DataForSEO/);
});
