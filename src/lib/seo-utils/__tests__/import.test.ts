/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    seoUtilsSync: { findUnique: jest.fn(), upsert: jest.fn() },
    seoUtilsLink: { findMany: jest.fn(), create: jest.fn(), updateMany: jest.fn() },
    clientAccount: { findMany: jest.fn() },
    mapGridRun: { findUnique: jest.fn(), create: jest.fn() },
  },
}));
jest.mock("@/lib/seo-utils/bridge", () => ({
  seoUtilsConfigured: jest.fn(() => true),
  fetchGridReports: jest.fn(),
  fetchGridSnapshots: jest.fn(),
}));
jest.mock("@/lib/gbp/linkage", () => ({ getClientGbpLocations: jest.fn() }));

import prisma from "@/lib/prisma";
import { fetchGridReports, fetchGridSnapshots, seoUtilsConfigured } from "@/lib/seo-utils/bridge";
import { getClientGbpLocations } from "@/lib/gbp/linkage";
import { importSeoUtilsGrids } from "@/lib/seo-utils/import";
import type { BridgeGridReport, BridgeGridSnapshot } from "@/lib/seo-utils/types";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const reports = fetchGridReports as jest.Mock;
const snaps = fetchGridSnapshots as jest.Mock;
const locations = getClientGbpLocations as jest.Mock;

const report = (id: number, name: string, placeId: string | null, keywords: string[] = ["a", "b"]): BridgeGridReport => ({
  id,
  name,
  placeId,
  centerLat: 0,
  centerLng: 0,
  gridSize: 9,
  spacing: 3,
  unit: "miles",
  schedule: "monthly",
  keywords,
  latestSnapshotAt: null,
});
const snapshot = (id: number, reportId = 1): BridgeGridSnapshot => ({
  id,
  reportId,
  createdAt: "2026-11-01 00:01:28",
  totalGridPoints: 81,
  summary: {
    points: [[1, 2]],
    keywords: [{ keyword: "a", ranks: [3], avgRank: 3, top3: 1, top10: 1, found: 1 }],
    competitors: [],
  },
});

beforeEach(() => {
  jest.clearAllMocks();
  (seoUtilsConfigured as jest.Mock).mockReturnValue(true);
  db.seoUtilsSync.findUnique.mockResolvedValue({ kind: "grid", cursor: "100" });
  db.seoUtilsLink.findMany.mockResolvedValue([]);
  db.clientAccount.findMany.mockResolvedValue([
    { id: "believe", businessName: "Believe Plumbing", gbpLocationIds: "123" },
  ]);
  db.mapGridRun.findUnique.mockResolvedValue(null);
  locations.mockResolvedValue([{ name: "accounts/1/locations/123", title: "Believe", address: null, placeId: "ChIJ-believe" }]);
  reports.mockResolvedValue([]);
  snaps.mockResolvedValue({ snapshots: [], nextAfter: null });
});

it("does nothing when the bridge isn't configured", async () => {
  (seoUtilsConfigured as jest.Mock).mockReturnValue(false);
  expect(await importSeoUtilsGrids()).toEqual({ reports: 0, newLinks: 0, runs: 0, skipped: "not-configured" });
  expect(reports).not.toHaveBeenCalled();
  expect(db.seoUtilsSync.upsert).not.toHaveBeenCalled();
});

it("creates a SUGGESTED link for a new report, matched by place id", async () => {
  reports.mockResolvedValue([report(59, "Believe Plumbing, Hayden, ID", "ChIJ-believe")]);
  const out = await importSeoUtilsGrids();
  expect(out.newLinks).toBe(1);
  expect(db.seoUtilsLink.create).toHaveBeenCalledWith({
    data: expect.objectContaining({
      kind: "GRID",
      sourceKey: "59",
      label: "Believe Plumbing, Hayden, ID",
      keywordCount: 2,
      status: "SUGGESTED",
      clientAccountId: "believe",
      suggestedReason: "place_id",
    }),
  });
});

it("only considers active house clients for suggestions", async () => {
  reports.mockResolvedValue([report(59, "Believe Plumbing", "ChIJ-believe")]);
  await importSeoUtilsGrids();
  expect(db.clientAccount.findMany).toHaveBeenCalledWith(
    expect.objectContaining({ where: expect.objectContaining({ status: "ACTIVE", agencyId: "agency_magnet" }) })
  );
});

it("updates an existing link's label and keyword count but never its client or status", async () => {
  db.seoUtilsLink.findMany.mockResolvedValue([{ sourceKey: "59" }]);
  reports.mockResolvedValue([report(59, "Believe Plumbing (renamed)", "ChIJ-believe", ["a", "b", "c"])]);
  await importSeoUtilsGrids();
  expect(db.seoUtilsLink.create).not.toHaveBeenCalled();
  expect(db.seoUtilsLink.updateMany).toHaveBeenCalledWith({
    where: { kind: "GRID", sourceKey: "59" },
    data: { label: "Believe Plumbing (renamed)", keywordCount: 3 },
  });
  expect(locations).not.toHaveBeenCalled(); // no new reports → no GBP lookups
});

it("pulls snapshots page by page from the saved cursor and stores each run with its keywords", async () => {
  snaps
    .mockResolvedValueOnce({ snapshots: [snapshot(101), snapshot(102)], nextAfter: 102 })
    .mockResolvedValueOnce({ snapshots: [snapshot(103)], nextAfter: null });
  const out = await importSeoUtilsGrids();
  expect(snaps.mock.calls.map((c) => c[0])).toEqual([100, 102]);
  expect(out.runs).toBe(3);
  expect(db.mapGridRun.create).toHaveBeenCalledTimes(3);
  expect(db.mapGridRun.create.mock.calls[0][0].data).toMatchObject({
    snapshotId: 101,
    reportId: 1,
    ranAt: new Date("2026-11-01T00:01:28Z"),
    gridSize: 1,
    pointCount: 1,
    keywords: { create: [{ keyword: "a", avgRank: 3, top3: 1, top10: 1, found: 1, ranks: [3] }] },
  });
  const cursors = db.seoUtilsSync.upsert.mock.calls.map((c) => c[0].update.cursor).filter(Boolean);
  expect(cursors).toEqual(["102", "103"]);
});

it("skips a snapshot that is already stored", async () => {
  db.mapGridRun.findUnique.mockResolvedValue({ id: "r1" });
  snaps.mockResolvedValueOnce({ snapshots: [snapshot(101)], nextAfter: null });
  const out = await importSeoUtilsGrids();
  expect(out.runs).toBe(0);
  expect(db.mapGridRun.create).not.toHaveBeenCalled();
});

it("keeps earlier pages and the last saved cursor when the bridge fails mid-way, and doesn't throw", async () => {
  snaps
    .mockResolvedValueOnce({ snapshots: [snapshot(101)], nextAfter: 101 })
    .mockRejectedValueOnce(new Error("busy"));
  const out = await importSeoUtilsGrids();
  expect(out.runs).toBe(1);
  const updates = db.seoUtilsSync.upsert.mock.calls.map((c) => c[0].update);
  expect(updates.some((u) => u.cursor === "101")).toBe(true);
  expect(updates[updates.length - 1]).toMatchObject({ lastError: "busy" });
  expect(updates.some((u) => u.cursor && u.cursor !== "101")).toBe(false);
});

it("never moves the cursor past a run that is still pending", async () => {
  // Run 102 started before 103 but is still running; 103 already finished.
  snaps.mockResolvedValueOnce({ snapshots: [snapshot(101), snapshot(103)], nextAfter: null, minPendingId: 102 });
  const out = await importSeoUtilsGrids();
  expect(out.runs).toBe(2); // 103 is stored now; re-reading it later is skipped as already stored
  const cursors = db.seoUtilsSync.upsert.mock.calls.map((c) => c[0].update.cursor).filter(Boolean);
  expect(cursors).toEqual(["101"]);
});

it("a pending run below the saved cursor never moves the cursor backwards", async () => {
  snaps.mockResolvedValueOnce({ snapshots: [snapshot(105)], nextAfter: null, minPendingId: 90 });
  await importSeoUtilsGrids();
  const cursors = db.seoUtilsSync.upsert.mock.calls.map((c) => c[0].update.cursor).filter(Boolean);
  expect(cursors).toEqual([]); // stays at the saved 100
});

it("a second import while one is running is skipped, not run twice", async () => {
  let release: () => void = () => {};
  reports.mockImplementationOnce(() => new Promise((r) => (release = () => r([]))));
  const first = importSeoUtilsGrids();
  const second = await importSeoUtilsGrids();
  expect(second).toEqual({ reports: 0, newLinks: 0, runs: 0, skipped: "running" });
  release();
  expect((await first).skipped).toBeNull();
  expect(reports).toHaveBeenCalledTimes(1);
  // and once finished, the next import runs again
  expect((await importSeoUtilsGrids()).skipped).toBeNull();
});
