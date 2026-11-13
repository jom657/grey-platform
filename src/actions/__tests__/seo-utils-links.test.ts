/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    seoUtilsLink: { findUnique: jest.fn(), update: jest.fn(), findMany: jest.fn() },
    seoUtilsLinkChange: { create: jest.fn() },
    clientAccount: { findUnique: jest.fn(), findMany: jest.fn() },
    mapGridRun: { deleteMany: jest.fn(), updateMany: jest.fn(), groupBy: jest.fn() },
    seoUtilsSync: { findUnique: jest.fn() },
    $transaction: jest.fn(async (ops: unknown[]) => Promise.all(ops)),
  },
}));
jest.mock("@/lib/role-guards", () => ({ rejectIfClient: jest.fn() }));
jest.mock("@/lib/project-analytics/access", () => ({ requireProjectAnalyticsAccess: jest.fn() }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/seo-utils/import", () => ({ importSeoUtilsGrids: jest.fn() }));

import prisma from "@/lib/prisma";
import { rejectIfClient } from "@/lib/role-guards";
import { importSeoUtilsGrids } from "@/lib/seo-utils/import";
import { listSeoUtilsLinks, setSeoUtilsLink, syncSeoUtilsNow } from "@/actions/seo-utils";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const guard = rejectIfClient as jest.Mock;

const LINK = { id: "l1", kind: "GRID", sourceKey: "59", clientAccountId: null, status: "SUGGESTED" };
const HOUSE = { id: "c1", status: "ACTIVE", agencyId: "agency_magnet" };

beforeEach(() => {
  jest.clearAllMocks();
  guard.mockResolvedValue({ ok: true, role: "MEMBER", userId: "u1" });
  db.seoUtilsLink.findUnique.mockResolvedValue(LINK);
  db.clientAccount.findUnique.mockResolvedValue(HOUSE);
});

it("CLIENT users are refused by every action", async () => {
  guard.mockResolvedValue({ ok: false, error: "Forbidden" });
  expect(await setSeoUtilsLink("l1", { clientAccountId: "c1", status: "CONFIRMED" })).toEqual({ ok: false, error: "Forbidden" });
  await expect(listSeoUtilsLinks("GRID")).rejects.toThrow("Forbidden");
  expect(await syncSeoUtilsNow()).toEqual({ ok: false, error: "Forbidden" });
  expect(db.seoUtilsLink.update).not.toHaveBeenCalled();
  expect(importSeoUtilsGrids).not.toHaveBeenCalled();
});

it("a MEMBER can confirm a link, which is logged with who and what changed", async () => {
  expect(await setSeoUtilsLink("l1", { clientAccountId: "c1", status: "CONFIRMED" })).toEqual({ ok: true });
  expect(db.seoUtilsLink.update).toHaveBeenCalledWith({
    where: { id: "l1" },
    data: { clientAccountId: "c1", status: "CONFIRMED", updatedById: "u1" },
  });
  expect(db.seoUtilsLinkChange.create).toHaveBeenCalledWith({
    data: { linkId: "l1", userId: "u1", fromClientId: null, toClientId: "c1", fromStatus: "SUGGESTED", toStatus: "CONFIRMED" },
  });
});

it("confirming needs a client", async () => {
  expect(await setSeoUtilsLink("l1", { clientAccountId: null, status: "CONFIRMED" })).toEqual({ ok: false, error: "Pick a client first" });
  expect(db.seoUtilsLink.update).not.toHaveBeenCalled();
});

it("refuses a white-label client", async () => {
  db.clientAccount.findUnique.mockResolvedValue({ id: "w1", status: "ACTIVE", agencyId: "agency_kogan" });
  expect(await setSeoUtilsLink("l1", { clientAccountId: "w1", status: "CONFIRMED" })).toEqual({
    ok: false,
    error: "Only Magnet clients can be linked",
  });
  expect(db.seoUtilsLink.update).not.toHaveBeenCalled();
});

it("refuses an inactive or unknown client", async () => {
  db.clientAccount.findUnique.mockResolvedValue({ id: "c2", status: "CANCELLED", agencyId: "agency_magnet" });
  expect((await setSeoUtilsLink("l1", { clientAccountId: "c2", status: "CONFIRMED" })).ok).toBe(false);
  db.clientAccount.findUnique.mockResolvedValue(null);
  expect((await setSeoUtilsLink("l1", { clientAccountId: "nope", status: "CONFIRMED" })).ok).toBe(false);
  expect(db.seoUtilsLink.update).not.toHaveBeenCalled();
});

it("ignoring a report clears nothing it doesn't need to and never touches runs", async () => {
  expect(await setSeoUtilsLink("l1", { clientAccountId: null, status: "IGNORED" })).toEqual({ ok: true });
  expect(db.seoUtilsLink.update.mock.calls[0][0].data).toMatchObject({ status: "IGNORED", clientAccountId: null });
});

it("re-linking a confirmed report to another client keeps its runs", async () => {
  db.seoUtilsLink.findUnique.mockResolvedValue({ ...LINK, clientAccountId: "c0", status: "CONFIRMED" });
  expect(await setSeoUtilsLink("l1", { clientAccountId: "c1", status: "CONFIRMED" })).toEqual({ ok: true });
  expect(db.seoUtilsLinkChange.create.mock.calls[0][0].data).toMatchObject({ fromClientId: "c0", toClientId: "c1" });
  expect(db.mapGridRun.deleteMany).not.toHaveBeenCalled();
  expect(db.mapGridRun.updateMany).not.toHaveBeenCalled();
});

it("an unknown link is an error", async () => {
  db.seoUtilsLink.findUnique.mockResolvedValue(null);
  expect((await setSeoUtilsLink("x", { clientAccountId: "c1", status: "CONFIRMED" })).ok).toBe(false);
});

it("lists only active house clients to pick from", async () => {
  db.seoUtilsLink.findMany.mockResolvedValue([]);
  db.clientAccount.findMany.mockResolvedValue([]);
  db.mapGridRun.groupBy.mockResolvedValue([]);
  db.seoUtilsSync.findUnique.mockResolvedValue(null);
  await listSeoUtilsLinks("GRID");
  expect(db.clientAccount.findMany).toHaveBeenCalledWith(
    expect.objectContaining({ where: { status: "ACTIVE", agencyId: "agency_magnet" } })
  );
});

it("Sync now runs the import and reports what it did", async () => {
  (importSeoUtilsGrids as jest.Mock).mockResolvedValue({ reports: 3, newLinks: 1, runs: 4, skipped: null });
  expect(await syncSeoUtilsNow()).toEqual({ ok: true, runs: 4, newLinks: 1 });
  (importSeoUtilsGrids as jest.Mock).mockResolvedValue({ reports: 0, newLinks: 0, runs: 0, skipped: "not-configured" });
  expect(await syncSeoUtilsNow()).toEqual({ ok: false, error: "The SEO Utils bridge isn't set up yet" });
});

it("Sync now says so when a sync is already running", async () => {
  (importSeoUtilsGrids as jest.Mock).mockResolvedValue({ reports: 0, newLinks: 0, runs: 0, skipped: "running" });
  expect(await syncSeoUtilsNow()).toEqual({ ok: false, error: "A sync is already running. Try again in a few minutes." });
});
