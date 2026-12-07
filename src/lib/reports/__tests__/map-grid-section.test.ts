/**
 * @jest-environment node
 */
// readMapGrid: platform grids (feature-gated, month-bounded, no competitors) first, then the house
// client's SEO Utils labels.
const mockPrisma = {
  clientAccount: { findUnique: jest.fn() },
  mapGrid: { findMany: jest.fn() },
};
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: mockPrisma }));
const mapLocationsForClient = jest.fn();
jest.mock("@/lib/seo-utils/grid-summary", () => ({ mapLocationsForClient: (...a: unknown[]) => mapLocationsForClient(...a) }));
jest.mock("@/lib/analytics-snapshots", () => ({ readSnapshot: jest.fn() }));

import { readMapGrid } from "../sections";

const END_OF_OCT = new Date(Date.UTC(2026, 10, 1) - 1);
const kw = (top3: number) => [{ keyword: "plumber", avgRank: 5, top3, ranks: [1, 2, null, 4, 5, 6, 7, 8, 9] }];
const run = (ranAt: string, top3: number, o: Record<string, unknown> = {}) => ({
  status: "DONE",
  error: null,
  ranAt: new Date(ranAt),
  geometryVersion: 1,
  baseline: false,
  gridSize: 3,
  pointCount: 9,
  points: [[1, 2]],
  competitors: [{ placeId: "p", title: "Rival Plumbing", rating: 4, reviews: 9, avgRank: 3, beatsInTop3: 4 }],
  keywords: kw(top3),
  ...o,
});
const dbGrid = (runs: ReturnType<typeof run>[]) => ({
  id: "g1",
  label: "Main street",
  businessName: "Smith Plumbing",
  address: "1 Main St",
  placeId: "p1",
  cid: null,
  centerLat: 30,
  centerLng: -97,
  gridSize: 3,
  radiusMiles: 3,
  keywords: ["plumber"],
  active: true,
  nextRunAt: new Date("2026-12-20T00:00:00Z"),
  geometryVersion: 1,
  runs,
});
const threeRuns = () => [
  run("2026-11-15T00:00:00Z", 7),
  run("2026-10-15T00:00:00Z", 5),
  run("2026-09-15T00:00:00Z", 2, { baseline: true }),
];

beforeEach(() => {
  jest.clearAllMocks();
  mapLocationsForClient.mockResolvedValue([]);
});

it("white-label client with the feature: After = the month's scan, Before = the baseline, no competitors", async () => {
  mockPrisma.clientAccount.findUnique.mockResolvedValue({ agency: { kind: "WHITE_LABEL", features: ["tool:map-grids"] } });
  mockPrisma.mapGrid.findMany.mockResolvedValue([dbGrid(threeRuns())]);
  const g = await readMapGrid("clientB", END_OF_OCT);
  expect(g!.links).toEqual([]);
  expect(g!.grids).toHaveLength(1);
  const view = g!.grids[0];
  expect(view.keywordsView[0].latest).toMatchObject({ ranAt: "2026-10-15T00:00:00.000Z", top3: 5 });
  expect(view.keywordsView[0].before).toMatchObject({ ranAt: "2026-09-15T00:00:00.000Z", top3: 2 });
  expect(view.competitors).toBeNull();
  expect(view.label).toBe("Main street");
});

it("strips the team-only parts of the view (errors, cost, Run now, schedule)", async () => {
  mockPrisma.clientAccount.findUnique.mockResolvedValue({ agency: { kind: "WHITE_LABEL", features: ["tool:map-grids"] } });
  mockPrisma.mapGrid.findMany.mockResolvedValue([
    dbGrid([run("2026-10-20T00:00:00Z", 0, { status: "FAILED", error: "DataForSEO 500" }), ...threeRuns().slice(1)]),
  ]);
  const view = (await readMapGrid("clientB", END_OF_OCT))!.grids[0];
  expect(view).toMatchObject({ lastError: null, canRunNow: false, runNowBlockedReason: null, costPerScanUsd: 0, nextRunAt: null, running: false });
  expect(JSON.stringify(view)).not.toMatch(/DataForSEO|SEO Utils|Magnet|Rival/);
});

it("After is the baseline itself → no Before", async () => {
  mockPrisma.clientAccount.findUnique.mockResolvedValue({ agency: { kind: "WHITE_LABEL", features: ["tool:map-grids"] } });
  mockPrisma.mapGrid.findMany.mockResolvedValue([dbGrid(threeRuns())]);
  const view = (await readMapGrid("clientB", new Date("2026-09-30T23:59:59.999Z")))!.grids[0];
  expect(view.keywordsView[0].latest).toMatchObject({ top3: 2 });
  expect(view.keywordsView[0].before).toBeNull();
});

it("feature off and no SEO Utils links → null; feature off with links → labels only", async () => {
  mockPrisma.clientAccount.findUnique.mockResolvedValue({ agency: { kind: "WHITE_LABEL", features: [] } });
  expect(await readMapGrid("clientB", END_OF_OCT)).toBeNull();
  expect(mockPrisma.mapGrid.findMany).not.toHaveBeenCalled();

  mockPrisma.clientAccount.findUnique.mockResolvedValue({ agency: { kind: "HOUSE", features: [] } });
  mapLocationsForClient.mockResolvedValue([{ linkId: "l1", label: "Believe Plumbing, Hayden", ranAt: "2026-10-20T00:00:00.000Z", keywords: [{}, {}] }]);
  const g = await readMapGrid("clientA", END_OF_OCT);
  expect(g).toEqual({ grids: [], links: [{ id: "l1", label: "Believe Plumbing, Hayden", url: null, keywordCount: 2, ranAt: "2026-10-20T00:00:00.000Z" }] });
  expect(mapLocationsForClient).toHaveBeenCalledWith("clientA", { includeCompetitors: false });
});

it("a grid with no scan up to the month is left out", async () => {
  mockPrisma.clientAccount.findUnique.mockResolvedValue({ agency: { kind: "WHITE_LABEL", features: ["tool:map-grids"] } });
  mockPrisma.mapGrid.findMany.mockResolvedValue([dbGrid(threeRuns())]);
  expect(await readMapGrid("clientB", new Date("2026-08-31T23:59:59.999Z"))).toBeNull();
});
