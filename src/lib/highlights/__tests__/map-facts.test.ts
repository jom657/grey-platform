/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findUnique: jest.fn() },
    seoUtilsLink: { findMany: jest.fn() },
    mapGrid: { findMany: jest.fn() },
    mapGridRun: { findFirst: jest.fn() },
  },
}));

import prisma from "@/lib/prisma";
import { mapFacts } from "../map-facts";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;

type Kw = [string, number, number]; // keyword, avgRank, top3
const run = (keywords: Kw[], pointCount = 81) => ({
  pointCount,
  keywords: keywords.map(([keyword, avgRank, top3]) => ({ keyword, avgRank, top3 })),
});

/** Runs per report id: [inside the month, inside the previous month]. */
function runs(map: Record<string, [ReturnType<typeof run> | null, ReturnType<typeof run> | null]>) {
  db.mapGridRun.findFirst.mockImplementation(async ({ where }: { where: { reportId: number; ranAt: { gte: Date } } }) => {
    const pair = map[String(where.reportId)];
    if (!pair) return null;
    return where.ranAt.gte.toISOString().startsWith("2026-10") ? pair[0] : pair[1];
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  db.clientAccount.findUnique.mockResolvedValue({ agencyId: "agency_magnet" });
  db.seoUtilsLink.findMany.mockResolvedValue([{ sourceKey: "59", label: "Believe Plumbing, Hayden", keywordCount: 2 }]);
  db.mapGrid.findMany.mockResolvedValue([]);
});

it("reports one location month vs month: average rank, top 3 share, movers", async () => {
  runs({
    "59": [
      run([["plumber", 3, 40], ["drain cleaning", 5, 20]]),
      run([["plumber", 6, 20], ["drain cleaning", 5.5, 18]]),
    ],
  });
  const f = await mapFacts("c1", "2026-10");
  expect(f).toEqual({
    locations: [
      {
        label: "Believe Plumbing, Hayden",
        avgRank: { current: 4, prior: 5.8 },
        top3Share: { current: 37, prior: 23.5 },
        movers: [{ keyword: "plumber", current: 3, prior: 6 }],
      },
    ],
  });
});

it("asks for the last run inside each calendar month", async () => {
  runs({ "59": [run([["plumber", 3, 40]]), null] });
  await mapFacts("c1", "2026-10");
  expect(db.mapGridRun.findFirst).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { source: "SEO_UTILS", reportId: 59, ranAt: { gte: new Date("2026-10-01T00:00:00Z"), lt: new Date("2026-11-01T00:00:00Z") } },
      orderBy: { ranAt: "desc" },
    })
  );
});

it("no run in the previous month → priors are null and there are no movers", async () => {
  runs({ "59": [run([["plumber", 3, 40]]), null] });
  const f = await mapFacts("c1", "2026-10");
  expect(f?.locations[0]).toMatchObject({ avgRank: { current: 3, prior: null }, top3Share: { current: 49.4, prior: null }, movers: [] });
});

it("compares only keywords present in both runs", async () => {
  runs({
    "59": [
      run([["plumber", 3, 40], ["new keyword", 21, 0]]),
      run([["plumber", 6, 20], ["dropped keyword", 1, 81]]),
    ],
  });
  const loc = (await mapFacts("c1", "2026-10"))!.locations[0];
  expect(loc.avgRank).toEqual({ current: 3, prior: 6 });
  expect(loc.movers.map((m) => m.keyword)).toEqual(["plumber"]);
});

it("skips a location with no run in the month, and returns null when none is left", async () => {
  runs({ "59": [null, run([["plumber", 6, 20]])] });
  expect(await mapFacts("c1", "2026-10")).toBeNull();
});

it("at most 3 locations, most keywords first", async () => {
  db.seoUtilsLink.findMany.mockResolvedValue([
    { sourceKey: "1", label: "A", keywordCount: 2 },
    { sourceKey: "2", label: "B", keywordCount: 9 },
    { sourceKey: "3", label: "C", keywordCount: 5 },
    { sourceKey: "4", label: "D", keywordCount: 7 },
  ]);
  const r = run([["plumber", 3, 40]]);
  runs({ "1": [r, null], "2": [r, null], "3": [r, null], "4": [r, null] });
  expect((await mapFacts("c1", "2026-10"))!.locations.map((l) => l.label)).toEqual(["B", "D", "C"]);
});

it("movers: at most 3, change of at least 1.0, biggest first", async () => {
  runs({
    "59": [
      run([["a", 2, 0], ["b", 10, 0], ["c", 5, 0], ["d", 4, 0], ["e", 7.5, 0]]),
      run([["a", 9, 0], ["b", 4, 0], ["c", 5.5, 0], ["d", 6, 0], ["e", 10, 0]]),
    ],
  });
  const movers = (await mapFacts("c1", "2026-10"))!.locations[0].movers;
  expect(movers.map((m) => m.keyword)).toEqual(["a", "b", "e"]);
});

it("only confirmed grid links count", async () => {
  runs({});
  await mapFacts("c1", "2026-10");
  expect(db.seoUtilsLink.findMany).toHaveBeenCalledWith(
    expect.objectContaining({ where: { kind: "GRID", status: "CONFIRMED", clientAccountId: "c1" } })
  );
});

it("white-label or missing client → null", async () => {
  db.clientAccount.findUnique.mockResolvedValue({ agencyId: "agency_kogan" });
  expect(await mapFacts("c1", "2026-10")).toBeNull();
  expect(await mapFacts(null, "2026-10")).toBeNull();
  expect(db.seoUtilsLink.findMany).not.toHaveBeenCalled();
});

describe("platform grids", () => {
  const ON = { kind: "WHITE_LABEL", features: ["tool:map-grids"] };
  type PRun = ReturnType<typeof run> & { geometryVersion: number };
  /** Platform runs per grid id: [inside the month, inside the previous month]. */
  function platformRuns(map: Record<string, [PRun | null, PRun | null]>, month = "2026-11") {
    db.mapGridRun.findFirst.mockImplementation(async ({ where }: { where: { gridId?: string; reportId?: number; geometryVersion?: number; ranAt: { gte: Date } } }) => {
      if (where.gridId === undefined) return run([["seo utils kw", 4, 10]]); // any SEO Utils link has a run in both months
      const pair = map[where.gridId];
      if (!pair) return null;
      const r = where.ranAt.gte.toISOString().startsWith(month) ? pair[0] : pair[1];
      if (r && where.geometryVersion !== undefined && r.geometryVersion !== where.geometryVersion) return null;
      return r;
    });
  }
  const prun = (keywords: Kw[], geometryVersion = 1): PRun => ({ ...run(keywords, 49), geometryVersion });

  it("a white-label client with the feature: one location from the month's and the previous month's DONE scans", async () => {
    db.clientAccount.findUnique.mockResolvedValue({ agencyId: "agency_b", agency: ON });
    db.mapGrid.findMany.mockResolvedValue([{ id: "g1", label: "Main street" }]);
    platformRuns({ g1: [prun([["plumber", 3, 30]]), prun([["plumber", 6, 10]])] });
    const f = await mapFacts("clientB", "2026-11");
    expect(f).toEqual({
      locations: [
        {
          label: "Main street",
          avgRank: { current: 3, prior: 6 },
          top3Share: { current: 61.2, prior: 20.4 },
          movers: [{ keyword: "plumber", current: 3, prior: 6 }],
        },
      ],
    });
    expect(db.mapGridRun.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { source: "PLATFORM", status: "DONE", gridId: "g1", ranAt: { gte: new Date("2026-11-01T00:00:00Z"), lt: new Date("2026-12-01T00:00:00Z") } },
        orderBy: { ranAt: "desc" },
      })
    );
    expect(db.seoUtilsLink.findMany).not.toHaveBeenCalled();
  });

  it("a previous-month scan of another geometry is not compared", async () => {
    db.clientAccount.findUnique.mockResolvedValue({ agencyId: "agency_b", agency: ON });
    db.mapGrid.findMany.mockResolvedValue([{ id: "g1", label: "Main street" }]);
    platformRuns({ g1: [prun([["plumber", 3, 30]], 2), prun([["plumber", 6, 10]], 1)] });
    const loc = (await mapFacts("clientB", "2026-11"))!.locations[0];
    expect(loc.avgRank).toEqual({ current: 3, prior: null });
  });

  it("feature off → no platform grids read", async () => {
    db.clientAccount.findUnique.mockResolvedValue({ agencyId: "agency_b", agency: { kind: "WHITE_LABEL", features: [] } });
    expect(await mapFacts("clientB", "2026-11")).toBeNull();
    expect(db.mapGrid.findMany).not.toHaveBeenCalled();
  });

  it("house client without the key: SEO Utils only (house is not exempt)", async () => {
    db.clientAccount.findUnique.mockResolvedValue({ agencyId: "agency_magnet", agency: { kind: "HOUSE", features: [] } });
    platformRuns({});
    const f = await mapFacts("c1", "2026-11");
    expect(f!.locations.map((l) => l.label)).toEqual(["Believe Plumbing, Hayden"]);
    expect(db.mapGrid.findMany).not.toHaveBeenCalled();
  });

  it("house client with 2 SEO Utils links + 2 platform grids: platform grids first, 3 locations in all", async () => {
    db.clientAccount.findUnique.mockResolvedValue({ agencyId: "agency_magnet", agency: { kind: "HOUSE", features: ["tool:map-grids"] } });
    db.seoUtilsLink.findMany.mockResolvedValue([
      { sourceKey: "1", label: "Link A", keywordCount: 2 },
      { sourceKey: "2", label: "Link B", keywordCount: 5 },
    ]);
    db.mapGrid.findMany.mockResolvedValue([
      { id: "g1", label: "Grid 1" },
      { id: "g2", label: "Grid 2" },
    ]);
    const r = prun([["plumber", 3, 30]]);
    platformRuns({ g1: [r, null], g2: [r, null] });
    const f = await mapFacts("c1", "2026-11");
    expect(f!.locations.map((l) => l.label)).toEqual(["Grid 1", "Grid 2", "Link B"]);
    expect(db.mapGrid.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { clientAccountId: "c1" } }));
  });
});
