const mockPrisma = {
  mapGrid: { findUnique: jest.fn(), findMany: jest.fn(), update: jest.fn() },
  mapGridKeyword: { createMany: jest.fn() },
  mapGridRun: {
    findMany: jest.fn(),
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
    count: jest.fn(),
  },
  $transaction: jest.fn(),
  $queryRaw: jest.fn(),
};
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: mockPrisma }));
jest.mock("@/lib/dataforseo/client", () => ({ isDataForSeoConfigured: jest.fn() }));
jest.mock("../scan", () => {
  class ScanError extends Error {
    calls: number;
    constructor(message: string, calls: number) {
      super(message);
      this.calls = calls;
    }
  }
  return { scanGrid: jest.fn(), ScanError };
});
jest.mock("@/lib/agencies/features", () => ({
  ...jest.requireActual("@/lib/agencies/features"),
  clientHasFeature: jest.fn(),
}));

import { isDataForSeoConfigured } from "@/lib/dataforseo/client";
import { clientHasFeature } from "@/lib/agencies/features";
import { RETENTION_RULES } from "@/lib/retention/rules";
import { scanGrid, ScanError } from "../scan";
import {
  executeMapGridRun,
  isStaleRun,
  lastRunNowBlock,
  runDueMapGrids,
  startMapGridRun,
} from "../runner";

const now = new Date("2026-12-07T12:00:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);
const DAY = 86_400_000;

function gridRow(over: Record<string, unknown> = {}, agency = { kind: "WHITE_LABEL", features: ["tool:map-grids"] }, status = "ACTIVE") {
  return {
    id: "g1", clientAccountId: "c1", active: true, gridSize: 3, radiusMiles: 2, centerLat: 40, centerLng: -75,
    geometryVersion: 2, keywords: ["plumber"], placeId: "p", cid: null, businessName: "Me",
    clientAccount: { status, agency }, ...over,
  };
}

beforeEach(() => {
  jest.resetAllMocks();
  (isDataForSeoConfigured as jest.Mock).mockReturnValue(true);
  (clientHasFeature as jest.Mock).mockResolvedValue(true);
  mockPrisma.$queryRaw.mockResolvedValue([]);
  mockPrisma.$transaction.mockImplementation((cb: (tx: unknown) => unknown) => cb(mockPrisma));
  mockPrisma.mapGridRun.findMany.mockResolvedValue([]);
  mockPrisma.mapGridRun.create.mockResolvedValue({ id: "r1" });
  mockPrisma.mapGridRun.updateMany.mockResolvedValue({ count: 1 });
  jest.spyOn(console, "error").mockImplementation(() => {});
});

describe("isStaleRun / lastRunNowBlock", () => {
  it("flags RUNNING older than 30 minutes only", () => {
    expect(isStaleRun({ status: "RUNNING", ranAt: new Date(now.getTime() - 31 * 60_000) }, now)).toBe(true);
    expect(isStaleRun({ status: "RUNNING", ranAt: new Date(now.getTime() - 29 * 60_000) }, now)).toBe(false);
    expect(isStaleRun({ status: "DONE", ranAt: hoursAgo(5) }, now)).toBe(false);
  });
  it("blocks on a DONE run under 24 h, not FAILED or older", () => {
    expect(lastRunNowBlock([{ status: "DONE", ranAt: hoursAgo(2) }], now)).toMatch(/^You can run this again after /);
    expect(lastRunNowBlock([{ status: "FAILED", ranAt: hoursAgo(2) }], now)).toBeNull();
    expect(lastRunNowBlock([{ status: "DONE", ranAt: hoursAgo(25) }], now)).toBeNull();
    expect(lastRunNowBlock([], now)).toBeNull();
  });
});

describe("startMapGridRun", () => {
  it("refuses when DataForSEO is not configured", async () => {
    (isDataForSeoConfigured as jest.Mock).mockReturnValue(false);
    expect(await startMapGridRun("g1", "u1", { now })).toEqual({ ok: false, error: "Map grid scans aren't set up on this server" });
  });
  it("refuses an inactive grid", async () => {
    mockPrisma.mapGrid.findUnique.mockResolvedValue(gridRow({ active: false }));
    expect((await startMapGridRun("g1", "u1", { now })).ok).toBe(false);
  });
  it("refuses a client that isn't ACTIVE", async () => {
    mockPrisma.mapGrid.findUnique.mockResolvedValue(gridRow({}, undefined, "CANCELLED"));
    expect((await startMapGridRun("g1", "u1", { now })).ok).toBe(false);
  });
  it("refuses an agency without the feature, the house agency included", async () => {
    mockPrisma.mapGrid.findUnique.mockResolvedValue(gridRow({}, { kind: "WHITE_LABEL", features: [] }));
    expect((await startMapGridRun("g1", "u1", { now })).ok).toBe(false);
    mockPrisma.mapGrid.findUnique.mockResolvedValue(gridRow({}, { kind: "HOUSE", features: [] }));
    expect((await startMapGridRun("g1", "u1", { now })).ok).toBe(false);
    expect(mockPrisma.mapGridRun.create).not.toHaveBeenCalled();
  });
  it("refuses while a non-stale run is RUNNING", async () => {
    mockPrisma.mapGrid.findUnique.mockResolvedValue(gridRow());
    mockPrisma.mapGridRun.findMany.mockResolvedValueOnce([{ id: "x", status: "RUNNING", ranAt: hoursAgo(0.1) }]);
    expect(await startMapGridRun("g1", "u1", { now })).toEqual({ ok: false, error: "A scan is already running" });
    expect(mockPrisma.mapGridRun.create).not.toHaveBeenCalled();
  });
  it("marks a stale RUNNING row FAILED and goes on", async () => {
    mockPrisma.mapGrid.findUnique.mockResolvedValue(gridRow());
    mockPrisma.mapGridRun.findMany
      .mockResolvedValueOnce([{ id: "old", status: "RUNNING", ranAt: hoursAgo(2) }])
      .mockResolvedValueOnce([]);
    expect(await startMapGridRun("g1", "u1", { now })).toEqual({ ok: true, runId: "r1" });
    expect(mockPrisma.mapGridRun.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: "FAILED", error: "Scan timed out" } }),
    );
  });
  it("blocks Run now after a DONE run under 24 h, but not monthly", async () => {
    mockPrisma.mapGrid.findUnique.mockResolvedValue(gridRow());
    mockPrisma.mapGridRun.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ status: "DONE", ranAt: hoursAgo(3) }]);
    const blocked = await startMapGridRun("g1", "u1", { now });
    expect(blocked.ok).toBe(false);
    expect(!blocked.ok && blocked.error).toMatch(/^You can run this again after /);

    mockPrisma.mapGridRun.findMany.mockResolvedValue([]);
    expect((await startMapGridRun("g1", null, { now, monthly: true })).ok).toBe(true);
  });
  it("locks the grid row inside the transaction before looking for a RUNNING run", async () => {
    const order: string[] = [];
    mockPrisma.mapGrid.findUnique.mockResolvedValue(gridRow());
    mockPrisma.$queryRaw.mockImplementation(async (strings: TemplateStringsArray, ...vals: unknown[]) => {
      order.push(`lock:${strings.join("?")}:${vals.join(",")}`);
      return [];
    });
    mockPrisma.mapGridRun.findMany.mockImplementation(async () => { order.push("find"); return []; });
    mockPrisma.mapGridRun.create.mockImplementation(async () => { order.push("create"); return { id: "r1" }; });
    mockPrisma.$transaction.mockImplementation(async (cb: (tx: unknown) => unknown) => {
      order.push("begin");
      return cb(mockPrisma);
    });
    await startMapGridRun("g1", "u1", { now, monthly: true });
    expect(order[0]).toBe("begin");
    expect(order[1]).toMatch(/^lock:.*FOR UPDATE.*:g1$/);
    expect(order.slice(2)).toEqual(["find", "create"]);
  });
  it("lets a FAILED run under 24 h through (the query only asks for DONE runs)", async () => {
    mockPrisma.mapGrid.findUnique.mockResolvedValue(gridRow());
    mockPrisma.mapGridRun.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([{ status: "FAILED", ranAt: hoursAgo(1) }]);
    expect((await startMapGridRun("g1", "u1", { now })).ok).toBe(true);
  });
  it("creates the RUNNING row with the grid's geometry", async () => {
    mockPrisma.mapGrid.findUnique.mockResolvedValue(gridRow());
    expect(await startMapGridRun("g1", "u1", { now })).toEqual({ ok: true, runId: "r1" });
    expect(mockPrisma.mapGridRun.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          source: "PLATFORM", status: "RUNNING", gridId: "g1", ranAt: now, gridSize: 3, pointCount: 9,
          radiusMiles: 2, centerLat: 40, centerLng: -75, geometryVersion: 2, startedById: "u1",
          points: [], competitors: [],
        },
      }),
    );
  });
});

describe("executeMapGridRun", () => {
  const ranAt = new Date("2026-12-07T11:59:00Z");
  const runRow = (over: Record<string, unknown> = {}) => ({
    id: "r1", status: "RUNNING", ranAt, gridSize: 3, radiusMiles: 2, centerLat: 40, centerLng: -75,
    geometryVersion: 2, gridId: "g1", grid: gridRow(), ...over,
  });
  const result = {
    points: [[1, 2]],
    keywords: [{ keyword: "plumber", avgRank: 3, top3: 5, top10: 8, found: 9, ranks: [1, null] }],
    competitors: [{ placeId: "x" }],
    calls: 9,
  };

  it("writes a DONE baseline run and schedules the next one in 30 days", async () => {
    mockPrisma.mapGridRun.findUnique.mockResolvedValue(runRow());
    (scanGrid as jest.Mock).mockResolvedValue(result);
    mockPrisma.mapGridRun.count.mockResolvedValue(0);
    await executeMapGridRun("r1");
    const { where: runWhere, data } = mockPrisma.mapGridRun.updateMany.mock.calls[0][0];
    expect(runWhere).toEqual({ id: "r1", status: "RUNNING" });
    expect(data).toMatchObject({ status: "DONE", baseline: true, points: result.points, competitors: result.competitors });
    expect(data.costUsd).toBeCloseTo(0.018);
    expect(mockPrisma.mapGridKeyword.createMany.mock.calls[0][0].data[0]).toMatchObject({
      runId: "r1", keyword: "plumber", avgRank: 3, ranks: [1, null],
    });
    expect(mockPrisma.mapGridRun.count).toHaveBeenCalledWith({
      where: { gridId: "g1", source: "PLATFORM", status: "DONE", geometryVersion: 2 },
    });
    expect(mockPrisma.mapGrid.update).toHaveBeenCalledWith({
      where: { id: "g1" },
      data: { nextRunAt: new Date(ranAt.getTime() + 30 * DAY) },
    });
  });
  it("is not the baseline when a DONE run exists for the geometry", async () => {
    mockPrisma.mapGridRun.findUnique.mockResolvedValue(runRow());
    (scanGrid as jest.Mock).mockResolvedValue(result);
    mockPrisma.mapGridRun.count.mockResolvedValue(1);
    await executeMapGridRun("r1");
    expect(mockPrisma.mapGridRun.updateMany.mock.calls[0][0].data.baseline).toBe(false);
  });
  it("a late finish leaves a run that is no longer RUNNING alone (no keywords, no schedule change)", async () => {
    mockPrisma.mapGridRun.findUnique.mockResolvedValue(runRow());
    (scanGrid as jest.Mock).mockResolvedValue(result);
    mockPrisma.mapGridRun.count.mockResolvedValue(0);
    mockPrisma.mapGridRun.updateMany.mockResolvedValue({ count: 0 });
    await executeMapGridRun("r1");
    expect(mockPrisma.mapGridRun.updateMany.mock.calls[0][0].where).toEqual({ id: "r1", status: "RUNNING" });
    expect(mockPrisma.mapGridKeyword.createMany).not.toHaveBeenCalled();
    expect(mockPrisma.mapGrid.update).not.toHaveBeenCalled();
  });
  it("a late failure leaves a run that is no longer RUNNING alone (no pause, no reschedule)", async () => {
    mockPrisma.mapGridRun.findUnique.mockResolvedValue(runRow());
    (scanGrid as jest.Mock).mockRejectedValue(new ScanError("boom", 1));
    mockPrisma.mapGridRun.findFirst.mockResolvedValue({ status: "FAILED", ranAt: hoursAgo(80) });
    mockPrisma.mapGridRun.updateMany.mockResolvedValue({ count: 0 });
    await executeMapGridRun("r1");
    expect(mockPrisma.mapGridRun.updateMany.mock.calls[0][0].where).toEqual({ id: "r1", status: "RUNNING" });
    expect(mockPrisma.mapGrid.update).not.toHaveBeenCalled();
  });
  it("FAILED on ScanError: cost, error, retry in 3 days, grid stays active after one failure", async () => {
    mockPrisma.mapGridRun.findUnique.mockResolvedValue(runRow());
    (scanGrid as jest.Mock).mockRejectedValue(new ScanError("DataForSEO 500", 5));
    mockPrisma.mapGridRun.findFirst.mockResolvedValue({ status: "DONE", ranAt: hoursAgo(700) });
    const before = Date.now();
    await executeMapGridRun("r1");
    const upd = mockPrisma.mapGridRun.updateMany.mock.calls[0][0].data;
    expect(upd).toMatchObject({ status: "FAILED", error: "DataForSEO 500" });
    expect(upd.costUsd).toBeCloseTo(0.01);
    const gridUpd = mockPrisma.mapGrid.update.mock.calls[0][0].data;
    expect(gridUpd.active).toBeUndefined();
    expect(gridUpd.nextRunAt.getTime()).toBeGreaterThanOrEqual(before + 3 * DAY);
  });
  it("pauses the grid when the previous run also FAILED", async () => {
    mockPrisma.mapGridRun.findUnique.mockResolvedValue(runRow());
    (scanGrid as jest.Mock).mockRejectedValue(new ScanError("boom", 1));
    mockPrisma.mapGridRun.findFirst.mockResolvedValue({ status: "FAILED", ranAt: hoursAgo(80) });
    await executeMapGridRun("r1");
    expect(mockPrisma.mapGrid.update.mock.calls[0][0].data.active).toBe(false);
  });
  it("counts a stale RUNNING previous run as FAILED", async () => {
    mockPrisma.mapGridRun.findUnique.mockResolvedValue(runRow());
    (scanGrid as jest.Mock).mockRejectedValue(new ScanError("boom", 1));
    mockPrisma.mapGridRun.findFirst.mockResolvedValue({ status: "RUNNING", ranAt: hoursAgo(50) });
    await executeMapGridRun("r1");
    expect(mockPrisma.mapGrid.update.mock.calls[0][0].data.active).toBe(false);
  });
  it("fails without calling the API when the feature was turned off", async () => {
    mockPrisma.mapGridRun.findUnique.mockResolvedValue(runRow());
    (clientHasFeature as jest.Mock).mockResolvedValue(false);
    mockPrisma.mapGridRun.findFirst.mockResolvedValue(null);
    await executeMapGridRun("r1");
    expect(scanGrid).not.toHaveBeenCalled();
    expect(mockPrisma.mapGridRun.updateMany.mock.calls[0][0].data).toMatchObject({
      status: "FAILED",
      error: "Map rank grids are turned off for this agency",
    });
  });
  it("never throws, even when the database does", async () => {
    mockPrisma.mapGridRun.findUnique.mockRejectedValue(new Error("db down"));
    await expect(executeMapGridRun("r1")).resolves.toBeUndefined();
    expect(mockPrisma.mapGridRun.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: "FAILED", error: "db down" } }),
    );
  });
  it("never throws when marking the run failed fails too", async () => {
    mockPrisma.mapGridRun.findUnique.mockRejectedValue(new Error("db down"));
    mockPrisma.mapGridRun.updateMany.mockRejectedValue(new Error("still down"));
    await expect(executeMapGridRun("r1")).resolves.toBeUndefined();
  });
});

describe("runDueMapGrids", () => {
  it("queries due, active grids of active clients with the feature, and scans one at a time", async () => {
    mockPrisma.mapGrid.findMany.mockResolvedValue([{ id: "g1" }, { id: "g2" }]);
    mockPrisma.mapGrid.findUnique.mockResolvedValue(gridRow());
    mockPrisma.mapGridRun.create.mockResolvedValueOnce({ id: "r1" }).mockResolvedValueOnce({ id: "r2" });
    const statuses: Record<string, string> = {};
    // r1 succeeds, r2 fails
    (scanGrid as jest.Mock)
      .mockResolvedValueOnce({ points: [], keywords: [], competitors: [], calls: 1 })
      .mockRejectedValueOnce(new ScanError("x", 1));
    mockPrisma.mapGridRun.updateMany.mockImplementation(async ({ where, data }: { where: { id: string }; data: { status: string } }) => {
      statuses[where.id] = data.status;
      return { count: 1 };
    });
    mockPrisma.mapGridRun.findUnique.mockImplementation(async ({ where, select }: { where: { id: string }; select?: unknown }) =>
      select ? { status: statuses[where.id] } : { id: where.id, status: "RUNNING", ranAt: now, gridSize: 3, gridId: "g1", grid: gridRow() },
    );
    mockPrisma.mapGridRun.count.mockResolvedValue(0);
    mockPrisma.mapGridRun.findFirst.mockResolvedValue(null);

    expect(await runDueMapGrids(now)).toEqual({ scanned: 2, failed: 1 });
    const where = mockPrisma.mapGrid.findMany.mock.calls[0][0].where;
    expect(where).toEqual({
      active: true,
      OR: [{ nextRunAt: { lte: now } }, { nextRunAt: null }],
      clientAccount: { status: "ACTIVE", agency: { features: { has: "tool:map-grids" } } },
    });
  });
});

describe("runDueMapGrids: one grid's error", () => {
  it("is counted as failed and the sweep goes on to the next grid", async () => {
    mockPrisma.mapGrid.findMany.mockResolvedValue([{ id: "g1" }, { id: "g2" }]);
    // g1: the start itself throws (lost connection); g2 scans fine.
    mockPrisma.$transaction.mockRejectedValueOnce(new Error("connection lost"));
    mockPrisma.mapGrid.findUnique.mockResolvedValue(gridRow({ id: "g2" }));
    mockPrisma.mapGridRun.create.mockResolvedValue({ id: "r2" });
    (scanGrid as jest.Mock).mockResolvedValue({ points: [], keywords: [], competitors: [], calls: 1 });
    mockPrisma.mapGridRun.findUnique.mockImplementation(async ({ select }: { select?: unknown }) =>
      select ? { status: "DONE" } : { id: "r2", status: "RUNNING", ranAt: now, gridSize: 3, gridId: "g2", grid: gridRow({ id: "g2" }) },
    );
    mockPrisma.mapGridRun.count.mockResolvedValue(0);
    mockPrisma.mapGridRun.findFirst.mockResolvedValue(null);

    expect(await runDueMapGrids(now)).toEqual({ scanned: 1, failed: 1 });
    expect(scanGrid).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledWith("[map-grids] sweep: grid failed:", "connection lost");
  });
});

describe("retention", () => {
  it("never nulls a baseline MapGridRun's points or competitors", () => {
    const rule = RETENTION_RULES.find((r) => r.name === "MapGridRun");
    expect(rule?.extraWhere).toBe(`"baseline" = false`);
  });
});
