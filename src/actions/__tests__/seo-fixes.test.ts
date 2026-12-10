jest.mock("@/lib/agencies/features", () => ({
  ...jest.requireActual("@/lib/agencies/features"),
  clientHasFeature: async () => true,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/agents/auth", () => ({ requireAdminOrManager: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    seoFix: {
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      aggregate: jest.fn().mockResolvedValue({ _sum: { expectedGain: 0 } }),
      count: jest.fn().mockResolvedValue(0),
      groupBy: jest.fn().mockResolvedValue([]),
    },
    seoScan: { findMany: jest.fn().mockResolvedValue([]) },
    seoFixConfig: { upsert: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    systemSettings: { upsert: jest.fn() },
    clientAccount: { findUnique: jest.fn().mockResolvedValue({ magnetClientId: 7 }) },
  },
}));
jest.mock("@/lib/seo-autopilot/scan", () => ({ startSeoScan: jest.fn().mockResolvedValue({ ok: true, message: "Scan started." }) }));
jest.mock("@/lib/seo-autopilot/regenerate", () => ({ startRegenerate: jest.fn() }));
jest.mock("@/lib/seo-autopilot/followups", () => ({ verifyDoneFix: jest.fn().mockResolvedValue(undefined) }));
jest.mock("@/lib/seo-autopilot/gsc", () => ({ fetchPageMetrics: jest.fn().mockResolvedValue({ clicks: 1, impressions: 10, ctr: 0.1, position: 4 }) }));
jest.mock("@/lib/seo-autopilot/gsc-store", () => ({ loadGscScope: jest.fn() }));
jest.mock("@/lib/seo-autopilot/limits", () => ({ checkAutopilotRunAllowed: jest.fn() }));
jest.mock("@/lib/seo-autopilot/fanout", () => ({ autopilotClients: jest.fn() }));
jest.mock("@/lib/magnet/db", () => ({ magnetQuery: jest.fn(), isMagnetConfigured: () => false }));

import { loadGscScope } from "@/lib/seo-autopilot/gsc-store";
import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { startSeoScan } from "@/lib/seo-autopilot/scan";
import { autopilotClients } from "@/lib/seo-autopilot/fanout";
import { checkAutopilotRunAllowed } from "@/lib/seo-autopilot/limits";
import {
  markSeoFixDone,
  skipSeoFix,
  scanClientNow,
  updateSeoFixConfig,
  reopenSeoFix,
  updateSeoAutopilotDailyCap,
  listSeoFixes,
  listSeoClients,
} from "@/actions/seo-fixes";

type M = jest.Mock;
const db = prisma as unknown as Record<string, Record<string, M>>;
const asRole = (role: string) => (requireAdminOrManager as M).mockResolvedValue({ userId: "u1", role });

beforeEach(() => {
  jest.clearAllMocks();
  (loadGscScope as jest.Mock).mockResolvedValue({ clientKey: 7, sourceIds: [11] });
  asRole("MEMBER");
  setFix({ id: "f1", status: "OPEN", clientAccountId: "c1", pageUrl: "https://a.com/x", type: "TITLE_META", query: "q" });
  twin = null;
  db.seoFix.updateMany.mockResolvedValue({ count: 1 });
});

/** The helpers read the fix by id (findFirst) and look for an open twin by page (findFirst with pageUrl). */
let twin: unknown = null;
function setFix(fix: Record<string, unknown>) {
  db.seoFix.findFirst.mockImplementation(async (a: { where: Record<string, unknown> }) => ("pageUrl" in a.where ? twin : fix));
}

test("a member can mark a fix done; baseline and live check start", async () => {
  expect((await markSeoFixDone("f1")).ok).toBe(true);
  const data = db.seoFix.updateMany.mock.calls[0][0].data;
  expect(data).toMatchObject({ status: "DONE", doneById: "u1", liveCheck: "PENDING", liveCheckTries: 0 });
  expect(data.baseline).toEqual({ clicks: 1, impressions: 10, ctr: 0.1, position: 4 });
});

test("done on a skipped fix is refused", async () => {
  setFix({ id: "f1", status: "SKIPPED" });
  expect((await markSeoFixDone("f1")).ok).toBe(false);
  expect(db.seoFix.updateMany).not.toHaveBeenCalled();
});

test("skip with OTHER needs a note", async () => {
  expect(await skipSeoFix("f1", "OTHER")).toEqual({ ok: false, message: "Add a short note for Other." });
  expect((await skipSeoFix("f1", "OTHER", "client wants to keep it")).ok).toBe(true);
  expect(db.seoFix.updateMany.mock.calls[0][0].data).toMatchObject({ status: "SKIPPED", skipReason: "OTHER", skipNote: "client wants to keep it" });
});

test("skip note is capped at 300 characters", async () => {
  expect((await skipSeoFix("f1", "OTHER", "x".repeat(301))).ok).toBe(false);
});

test("reopen only from skipped", async () => {
  expect((await reopenSeoFix("f1")).ok).toBe(false);
  setFix({ id: "f1", status: "SKIPPED" });
  expect((await reopenSeoFix("f1")).ok).toBe(true);
});

test("reopen is refused when another open fix covers the same page + type", async () => {
  setFix({ id: "f1", status: "SKIPPED", clientAccountId: "c1", pageUrl: "https://a.com/x", type: "TITLE_META" });
  twin = { id: "f2" };
  expect(await reopenSeoFix("f1")).toEqual({ ok: false, message: "There's already an open fix like this for this page." });
});

test("scan needs at least one type", async () => {
  expect(await scanClientNow("c1", [])).toEqual({ ok: false, message: "Pick at least one fix type." });
  await scanClientNow("c1", ["SCHEMA"]);
  expect(startSeoScan).toHaveBeenCalledWith({ clientAccountId: "c1", trigger: "MANUAL", types: ["SCHEMA"], userId: "u1" });
});

test("members can't change the cap or enrollment", async () => {
  expect(await updateSeoFixConfig("c1", { cap: 8 })).toEqual({ ok: false, message: "Only admins and managers can change this." });
  expect(db.seoFixConfig.upsert).not.toHaveBeenCalled();
});

test("cap is clamped to 1–20", async () => {
  asRole("MANAGER");
  await updateSeoFixConfig("c1", { cap: 0 });
  expect(db.seoFixConfig.upsert.mock.calls[0][0].update.cap).toBe(1);
  await updateSeoFixConfig("c1", { cap: 50, enabled: false });
  expect(db.seoFixConfig.upsert.mock.calls[1][0].update).toEqual({ cap: 20, enabled: false });
});

test("client users are rejected", async () => {
  (requireAdminOrManager as M).mockRejectedValue(new Error("Forbidden: internal team role required"));
  await expect(markSeoFixDone("f1")).rejects.toThrow(/Forbidden/);
});

test("only admins change the daily run cap; it's clamped to 1–200", async () => {
  asRole("MANAGER");
  expect(await updateSeoAutopilotDailyCap(60)).toEqual({ ok: false, message: "Only admins can change the daily limit." });
  asRole("ADMIN");
  await updateSeoAutopilotDailyCap(0);
  expect(db.systemSettings.upsert.mock.calls[0][0].update).toEqual({ seoAutopilotDailyRunCap: 1 });
  await updateSeoAutopilotDailyCap(999);
  expect(db.systemSettings.upsert.mock.calls[1][0].update).toEqual({ seoAutopilotDailyRunCap: 200 });
});

test("the clicks/mo estimate only adds up title/meta fixes (schema and refresh aren't monthly clicks)", async () => {
  await listSeoFixes({});
  expect(db.seoFix.aggregate.mock.calls[0][0].where).toMatchObject({ status: "OPEN", type: "TITLE_META" });

  (autopilotClients as M).mockResolvedValue([{ id: "c1", businessName: "Acme", enabled: true }]);
  (checkAutopilotRunAllowed as M).mockResolvedValue({ ok: true, used: 0, cap: 40 });
  db.seoFix.groupBy.mockResolvedValue([]);
  await listSeoClients();
  const gainGroup = db.seoFix.groupBy.mock.calls.find((c) => c[0]._sum)?.[0];
  expect(gainGroup.where).toMatchObject({ status: "OPEN", type: "TITLE_META" });
});

test("fix rows carry an honest label built from the evidence", async () => {
  db.seoFix.findMany.mockResolvedValue([
    {
      id: "f1",
      clientAccountId: "c1",
      clientAccount: { businessName: "Acme" },
      type: "SCHEMA",
      status: "OPEN",
      pageUrlRaw: "https://a.com/x",
      query: null,
      expectedGain: 3,
      gainLabel: "rich result eligible",
      evidence: { impressions90d: 300 },
      liveCheck: null,
      createdAt: new Date(),
      doneAt: null,
      result: null,
    },
  ]);
  const r = await listSeoFixes({});
  expect(r.rows[0].gainLabel).toBe("300 impressions (90 days)");
});
