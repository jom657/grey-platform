/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findUnique: jest.fn() },
    seoUtilsLink: { findMany: jest.fn() },
    mapGridRun: { findMany: jest.fn() },
    seoUtilsSync: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/project-analytics/access", () => ({ requireProjectAnalyticsAccess: jest.fn() }));
jest.mock("@/lib/role-guards", () => ({ rejectIfClient: jest.fn() }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/seo-utils/import", () => ({ importSeoUtilsGrids: jest.fn() }));

import prisma from "@/lib/prisma";
import { requireProjectAnalyticsAccess } from "@/lib/project-analytics/access";
import { getProjectMapRankings } from "@/actions/seo-utils";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const access = requireProjectAnalyticsAccess as jest.Mock;

const RUN = (id: string, ranAt: string) => ({
  id,
  ranAt: new Date(ranAt),
  gridSize: 9,
  pointCount: 81,
  competitors: [{ placeId: "X", title: "Rival", rating: 4.8, reviews: 50, avgRank: 2.1, beatsInTop3: 60 }],
  keywords: [{ keyword: "plumber", avgRank: 3.2, top3: 40 }],
});

beforeEach(() => {
  jest.clearAllMocks();
  access.mockResolvedValue({ userId: "u", role: "MEMBER", isClient: false, magnetClientId: 7, clientAccountId: "c1" });
  db.clientAccount.findUnique.mockResolvedValue({ agencyId: "agency_magnet" });
  db.seoUtilsLink.findMany.mockResolvedValue([{ id: "l1", sourceKey: "59", label: "Believe Plumbing, Hayden", keywordCount: 14 }]);
  db.mapGridRun.findMany.mockResolvedValue([RUN("r2", "2026-11-09T08:00:00Z"), RUN("r1", "2026-11-02T08:00:00Z")]);
  db.seoUtilsSync.findUnique.mockResolvedValue({ lastSuccessAt: new Date("2026-11-13T20:30:00Z") });
});

it("goes through the project analytics access check", async () => {
  access.mockRejectedValue(new Error("Forbidden"));
  await expect(getProjectMapRankings("p1")).rejects.toThrow("Forbidden");
});

it("shows only CONFIRMED grid links of the project's client", async () => {
  await getProjectMapRankings("p1");
  expect(db.seoUtilsLink.findMany).toHaveBeenCalledWith(
    expect.objectContaining({ where: { kind: "GRID", status: "CONFIRMED", clientAccountId: "c1" } })
  );
});

it("the team sees competitors", async () => {
  const r = await getProjectMapRankings("p1");
  if (r.state !== "ready") throw new Error("expected ready");
  expect(r.locations[0]).toMatchObject({ linkId: "l1", label: "Believe Plumbing, Hayden", gridSize: 9 });
  expect(r.locations[0].competitors?.[0]).toMatchObject({ title: "Rival", beatsInTop3: 60 });
  expect(r.lastImportAt).toBe("2026-11-13T20:30:00.000Z");
});

it("CLIENT users never get competitor names", async () => {
  access.mockResolvedValue({ userId: "u", role: "CLIENT", isClient: true, magnetClientId: 7, clientAccountId: "c1" });
  const r = await getProjectMapRankings("p1");
  if (r.state !== "ready") throw new Error("expected ready");
  expect(r.locations.every((l) => l.competitors === null)).toBe(true);
});

it("a white-label client's project shows nothing", async () => {
  db.clientAccount.findUnique.mockResolvedValue({ agencyId: "agency_kogan" });
  expect(await getProjectMapRankings("p1")).toEqual({ state: "none" });
  expect(db.mapGridRun.findMany).not.toHaveBeenCalled();
});

it("a project without a client account shows nothing", async () => {
  access.mockResolvedValue({ userId: "u", role: "MEMBER", isClient: false, magnetClientId: 7, clientAccountId: null });
  expect(await getProjectMapRankings("p1")).toEqual({ state: "none" });
});

it("no confirmed links, or links with no runs, show nothing", async () => {
  db.seoUtilsLink.findMany.mockResolvedValue([]);
  expect(await getProjectMapRankings("p1")).toEqual({ state: "none" });
  db.seoUtilsLink.findMany.mockResolvedValue([{ id: "l1", sourceKey: "59", label: "A", keywordCount: 3 }]);
  db.mapGridRun.findMany.mockResolvedValue([]);
  expect(await getProjectMapRankings("p1")).toEqual({ state: "none" });
});

it("several locations come back with the most keywords first", async () => {
  db.seoUtilsLink.findMany.mockResolvedValue([
    { id: "small", sourceKey: "1", label: "Small", keywordCount: 3 },
    { id: "big", sourceKey: "2", label: "Big", keywordCount: 14 },
  ]);
  const r = await getProjectMapRankings("p1");
  if (r.state !== "ready") throw new Error("expected ready");
  expect(r.locations.map((l) => l.linkId)).toEqual(["big", "small"]);
});
