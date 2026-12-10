jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findMany: jest.fn() },
    automation: { update: jest.fn() },
    automationClient: { findMany: jest.fn().mockResolvedValue([]) },
    seoScan: { findMany: jest.fn().mockResolvedValue([]) },
  },
}));
jest.mock("@/lib/seo-autopilot/scan", () => ({ runSeoScan: jest.fn(), sweepStaleScans: jest.fn() }));
jest.mock("@/lib/agents/skills/executor", () => ({ executeSkill: jest.fn() }));
jest.mock("@/lib/agents/skills/scheduler", () => ({ computeNextRun: jest.fn(() => new Date("2026-11-02T18:00:00Z")) }));
jest.mock("@/lib/notifications/discord", () => ({ notifyDiscord: jest.fn() }));
jest.mock("@/lib/automations/lead-digest", () => ({ maybeSendLeadDigest: jest.fn() }));
jest.mock("@/lib/automations/discord-digest", () => ({ maybeSendClientDiscordDigest: jest.fn() }));

import prisma from "@/lib/prisma";
import { runSeoScan } from "@/lib/seo-autopilot/scan";
import { runSeoAutopilotFanout } from "@/lib/seo-autopilot/fanout";
import { runAutomation } from "@/lib/automations/scheduler";

type M = jest.Mock;
const db = prisma as unknown as Record<string, Record<string, M>>;
const automation = (key: string) =>
  ({ id: "a1", key, name: "SEO Autopilot", skillId: "s1", skill: { id: "s1", name: "seo_autopilot" }, cronExpr: "0 18 * * 1", input: {}, digestChannel: null }) as never;
const now = new Date("2026-10-26T18:00:00Z");

beforeEach(() => {
  jest.clearAllMocks();
  db.clientAccount.findMany.mockResolvedValue([
    { id: "c1", businessName: "Acme", seoFixConfig: null },
    { id: "c2", businessName: "Off", seoFixConfig: { enabled: false } },
    { id: "c4", businessName: "Bravo", seoFixConfig: { enabled: true } },
  ]);
  (runSeoScan as M).mockResolvedValue({ ok: true, status: "drafted", message: "3 fixes", added: 3 });
});

test("runs enabled clients, including ones without AI Context", async () => {
  await runSeoAutopilotFanout(automation("seo-autopilot"), now);
  expect((runSeoScan as M).mock.calls.map(([a]) => a.clientAccountId)).toEqual(["c1", "c4"]);
  expect((runSeoScan as M).mock.calls[0][0]).toMatchObject({ trigger: "WEEKLY", automationId: "a1", skillId: "s1", skillName: "seo_autopilot" });
});

test("client selection is one query for ACTIVE clients with a live GSC source, and no magnet", async () => {
  await runSeoAutopilotFanout(automation("seo-autopilot"), now);
  expect(db.clientAccount.findMany).toHaveBeenCalledTimes(1);
  const where = db.clientAccount.findMany.mock.calls[0][0].where;
  expect(where).toMatchObject({
    status: "ACTIVE",
    dataSources: { some: { ids: { some: { service: "GOOGLE_GSC", active: true, releasedAt: null } } } },
  });
  expect(where).not.toHaveProperty("magnetClientId");
  expect(db.clientAccount.findMany.mock.calls[0][0].select).not.toHaveProperty("magnetClientId");
});

test("skips a client whose scan is already running (e.g. a Scan now)", async () => {
  db.seoScan.findMany.mockResolvedValueOnce([{ clientAccountId: "c4" }]);
  await runSeoAutopilotFanout(automation("seo-autopilot"), now);
  expect((runSeoScan as M).mock.calls.map(([a]) => a.clientAccountId)).toEqual(["c1"]);
});

test("runs clients one at a time", async () => {
  let active = 0;
  let max = 0;
  (runSeoScan as M).mockImplementation(async () => {
    active++;
    max = Math.max(max, active);
    await new Promise((r) => setTimeout(r, 5));
    active--;
    return { ok: true, status: "drafted", message: "", added: 1 };
  });
  await runSeoAutopilotFanout(automation("seo-autopilot"), now);
  expect(max).toBe(1);
});

test("paused / nothing-new count as ran; failures are recorded", async () => {
  (runSeoScan as M)
    .mockResolvedValueOnce({ ok: true, status: "paused", message: "Paused: 10 open", added: 0 })
    .mockResolvedValueOnce({ ok: false, status: "failed", message: "boom", added: 0 });
  expect(await runSeoAutopilotFanout(automation("seo-autopilot"), now)).toEqual({ ran: 1, failed: 1 });
  expect(db.automation.update).toHaveBeenLastCalledWith(
    expect.objectContaining({ data: { lastRunOk: false, lastRunError: "1 client scan(s) failed" } })
  );
});

test("runAutomation hands seo-autopilot to its own fan-out", async () => {
  await runAutomation(automation("seo-autopilot"), now);
  expect(runSeoScan).toHaveBeenCalled();
  expect(db.automationClient.findMany).not.toHaveBeenCalled();
});

test("other automations keep the shared fan-out", async () => {
  await runAutomation(automation("photo-optimization"), now);
  expect(runSeoScan).not.toHaveBeenCalled();
  expect(db.automationClient.findMany).toHaveBeenCalled();
});
