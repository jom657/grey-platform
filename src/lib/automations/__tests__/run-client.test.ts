jest.mock("@/lib/agencies/features", () => ({
  ...jest.requireActual("@/lib/agencies/features"),
  clientHasFeature: async () => true,
}));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findUnique: jest.fn() },
    automation: { findUniqueOrThrow: jest.fn(), findUnique: jest.fn() },
    skillRun: { findFirst: jest.fn(), findMany: jest.fn() },
  },
}));
const runClientOnce = jest.fn();
jest.mock("@/lib/automations/scheduler", () => ({ runClientOnce: (...a: unknown[]) => runClientOnce(...a) }));
jest.mock("@/lib/automations/discord-digest", () => ({ maybeSendClientDiscordDigest: jest.fn() }));
const startSeoScan = jest.fn();
const runSeoScan = jest.fn();
jest.mock("@/lib/seo-autopilot/scan", () => ({
  startSeoScan: (...a: unknown[]) => startSeoScan(...a),
  runSeoScan: (...a: unknown[]) => runSeoScan(...a),
}));

const runHighlightsForClient = jest.fn();
jest.mock("@/lib/highlights/automation", () => ({
  runHighlightsForClient: (...a: unknown[]) => runHighlightsForClient(...a),
}));

import prisma from "@/lib/prisma";
import { activeRunsByClient, checkClientRunnable, runAutomationForClient, startAutomationForClient } from "@/lib/automations/run-client";

const db = prisma as unknown as {
  clientAccount: { findUnique: jest.Mock };
  automation: { findUniqueOrThrow: jest.Mock; findUnique: jest.Mock };
  skillRun: { findFirst: jest.Mock; findMany: jest.Mock };
};

beforeEach(() => {
  jest.clearAllMocks();
  db.clientAccount.findUnique.mockResolvedValue({ businessName: "Acme", aiContext: "ctx", status: "ACTIVE" });
  db.automation.findUniqueOrThrow.mockResolvedValue({ skillId: "s1", input: {}, skill: { name: "photo_optimization" } });
  db.skillRun.findFirst.mockResolvedValue(null);
  db.automation.findUnique.mockResolvedValue({ key: "photo-optimization" });
});

describe("SEO Autopilot through the generic Run now", () => {
  it("start routes to startSeoScan (a scan with a scanId), not a bare skill run", async () => {
    db.automation.findUnique.mockResolvedValue({ key: "seo-autopilot" });
    startSeoScan.mockResolvedValue({ ok: true, message: "Scan started." });
    expect(await startAutomationForClient("a1", "c1")).toEqual({ ok: true, message: "Scan started." });
    expect(startSeoScan).toHaveBeenCalledWith({ clientAccountId: "c1", trigger: "MANUAL" });
    expect(runClientOnce).not.toHaveBeenCalled();
  });
  it("run awaits runSeoScan with the automation's skill", async () => {
    db.automation.findUnique.mockResolvedValue({ key: "seo-autopilot" });
    db.automation.findUniqueOrThrow.mockResolvedValue({ skillId: "s9", input: {}, skill: { name: "seo_autopilot" } });
    runSeoScan.mockResolvedValue({ ok: true, status: "drafted", message: "3 fixes", added: 3 });
    expect(await runAutomationForClient("a1", "c1")).toEqual({ ok: true, message: "3 fixes" });
    expect(runSeoScan).toHaveBeenCalledWith({ clientAccountId: "c1", trigger: "MANUAL", automationId: "a1", skillId: "s9", skillName: "seo_autopilot" });
    expect(runClientOnce).not.toHaveBeenCalled();
  });
});

describe("Monthly highlights through the generic Run now", () => {
  beforeEach(() => {
    db.automation.findUnique.mockResolvedValue({ key: "monthly-highlights" });
    db.automation.findUniqueOrThrow.mockResolvedValue({ skillId: "s7", input: {}, skill: { name: "monthly_highlights" } });
    runHighlightsForClient.mockResolvedValue({ ok: true, status: "drafted", summary: "September 2026 drafted, ready to review." });
  });

  it("drafts through the highlights pipeline, without needing AI Context", async () => {
    db.clientAccount.findUnique.mockResolvedValue({ businessName: "Acme", aiContext: "", status: "ACTIVE" });
    expect(await runAutomationForClient("a1", "c1")).toEqual({ ok: true, message: "September 2026 drafted, ready to review." });
    expect(runHighlightsForClient).toHaveBeenCalledWith({ automationId: "a1", skillId: "s7", skillName: "monthly_highlights", clientAccountId: "c1" });
    expect(runClientOnce).not.toHaveBeenCalled();
  });

  it("start runs in the background and refuses a second run", async () => {
    db.clientAccount.findUnique.mockResolvedValue({ businessName: "Acme", aiContext: "", status: "ACTIVE" });
    expect((await startAutomationForClient("a1", "c1")).ok).toBe(true);
    await new Promise((r) => setImmediate(r));
    expect(runHighlightsForClient).toHaveBeenCalled();
    db.skillRun.findFirst.mockResolvedValue({ id: "r1" });
    expect(await startAutomationForClient("a1", "c1")).toEqual({ ok: false, message: "A run is already in progress for this client." });
  });
});

describe("checkClientRunnable", () => {
  it("refuses cancelled clients and clients without AI Context", async () => {
    db.clientAccount.findUnique.mockResolvedValueOnce({ businessName: "A", aiContext: "ctx", status: "ARCHIVED" });
    expect((await checkClientRunnable("c")).ok).toBe(false);
    db.clientAccount.findUnique.mockResolvedValueOnce({ businessName: "A", aiContext: "  ", status: "ACTIVE" });
    expect(await checkClientRunnable("c")).toEqual({ ok: false, message: "This client has no AI Context to run against." });
    db.clientAccount.findUnique.mockResolvedValueOnce(null);
    expect((await checkClientRunnable("c")).ok).toBe(false);
  });
});

describe("startAutomationForClient", () => {
  it("returns before the run finishes", async () => {
    let finish!: (v: unknown) => void;
    runClientOnce.mockReturnValue(new Promise((r) => (finish = r)));
    const res = await startAutomationForClient("auto1", "c");
    expect(res.ok).toBe(true);
    await new Promise((r) => setImmediate(r));
    expect(runClientOnce).toHaveBeenCalledWith(expect.objectContaining({ automationId: "auto1", clientAccountId: "c", clientName: "Acme" }));
    finish({ ok: true, summary: "done" }); // was still running when we returned
  });

  it("refuses a second run while one is in progress (recent QUEUED/RUNNING only)", async () => {
    db.skillRun.findFirst.mockResolvedValue({ id: "r1" });
    expect(await startAutomationForClient("auto1", "c")).toEqual({ ok: false, message: "A run is already in progress for this client." });
    const where = db.skillRun.findFirst.mock.calls[0][0].where;
    expect(where).toMatchObject({ automationId: "auto1", clientAccountId: "c", status: { in: ["QUEUED", "RUNNING"] } });
    expect(where.queuedAt.gte.getTime()).toBeGreaterThan(Date.now() - 21 * 60_000);
    expect(runClientOnce).not.toHaveBeenCalled();
  });

  it("refuses clients that can't run, without starting anything", async () => {
    db.clientAccount.findUnique.mockResolvedValue({ businessName: "A", aiContext: "", status: "ACTIVE" });
    expect((await startAutomationForClient("auto1", "c")).ok).toBe(false);
    expect(runClientOnce).not.toHaveBeenCalled();
  });

  it("logs instead of crashing when the background run fails", async () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    runClientOnce.mockRejectedValue(new Error("sidecar down"));
    await startAutomationForClient("auto1", "c");
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    expect(spy).toHaveBeenCalledWith("[automations] background run failed", "auto1", "c", expect.any(Error));
    spy.mockRestore();
  });
});

it("activeRunsByClient maps clients to when their run was queued", async () => {
  const t = new Date();
  db.skillRun.findMany.mockResolvedValue([{ clientAccountId: "c", queuedAt: t }, { clientAccountId: null, queuedAt: t }]);
  expect([...(await activeRunsByClient("auto1"))]).toEqual([["c", t]]);
});
