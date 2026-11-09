/**
 * @jest-environment node
 */
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/agents/auth", () => ({
  requireAdminOrManager: jest.fn(async () => ({ userId: "u1", role: "ADMIN" })),
}));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    automation: { findUnique: jest.fn(), update: jest.fn() },
    automationClient: { findMany: jest.fn(async () => []), upsert: jest.fn() },
    clientAccount: { findMany: jest.fn(async () => []), findUnique: jest.fn() },
    skillRun: { findFirst: jest.fn() },
    blogContentRun: { count: jest.fn(async () => 0), updateMany: jest.fn(async () => ({ count: 0 })), findMany: jest.fn(async () => []) },
  },
}));
jest.mock("@/lib/magnet/db", () => ({ isMagnetConfigured: () => false, magnetQuery: jest.fn() }));
jest.mock("@/lib/automations/discord-digest", () => ({ maybeSendClientDiscordDigest: jest.fn() }));

import { setAutomationClientEnrollment } from "@/actions/automations";
import prisma from "@/lib/prisma";
import { blogRunRefusal } from "@/lib/blog/content-runs";
import { featureClientWhere } from "@/lib/agencies/features";
import { runAutomationForClient, startAutomationForClient } from "@/lib/automations/run-client";
import { runAutomation } from "@/lib/automations/scheduler";
import { autopilotClients } from "@/lib/seo-autopilot/fanout";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;

function agency(features: string[]) {
  db.clientAccount.findUnique.mockResolvedValue({
    agency: { kind: "WHITE_LABEL", features },
    aiContext: "x",
    status: "ACTIVE",
    website: "https://x.com",
    businessName: "Acme",
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  db.automation.findUnique.mockResolvedValue({ key: "photo-optimization" });
});

describe("enrolling", () => {
  it("refuses a client whose agency lacks the automation", async () => {
    agency(["tool:lsa"]);
    const r = await setAutomationClientEnrollment("auto1", "c1", true);
    expect(r.ok).toBe(false);
    expect(db.automationClient.upsert).not.toHaveBeenCalled();
  });

  it("allows it when the agency has the automation", async () => {
    agency(["automation:photo-optimization"]);
    expect((await setAutomationClientEnrollment("auto1", "c1", true)).ok).toBe(true);
    expect(db.automationClient.upsert).toHaveBeenCalled();
  });

  it("un-enrolling always works", async () => {
    agency([]);
    expect((await setAutomationClientEnrollment("auto1", "c1", false)).ok).toBe(true);
    expect(db.automationClient.upsert).toHaveBeenCalled();
  });
});

describe("running", () => {
  it("scheduled runs only load clients whose agency has the automation", async () => {
    await runAutomation(
      { id: "auto1", key: "photo-optimization", cronExpr: "0 0 * * *", skillId: "s", skill: { name: "n" }, input: null } as never,
      new Date(),
    );
    expect(db.automationClient.findMany.mock.calls[0][0].where.clientAccount).toMatchObject(
      featureClientWhere("automation:photo-optimization"),
    );
  });

  it("Run now refuses a client whose agency lacks the automation", async () => {
    agency(["tool:lsa"]);
    expect(await runAutomationForClient("auto1", "c1")).toMatchObject({ ok: false });
    expect(await startAutomationForClient("auto1", "c1")).toMatchObject({ ok: false });
    expect(db.skillRun.findFirst).not.toHaveBeenCalled();
  });

  it("Run now refuses SEO Autopilot and Monthly highlights too", async () => {
    agency([]);
    db.automation.findUnique.mockResolvedValue({ key: "seo-autopilot" });
    expect(await startAutomationForClient("auto1", "c1")).toMatchObject({ ok: false });
    db.automation.findUnique.mockResolvedValue({ key: "monthly-highlights" });
    expect(await runAutomationForClient("auto1", "c1")).toMatchObject({ ok: false });
  });

  it("a tool's own Run now is gated by the tool, not the automation", async () => {
    agency(["tool:photos"]);
    db.skillRun.findFirst.mockResolvedValue({ id: "busy" });
    expect(await startAutomationForClient("auto1", "c1", { feature: "tool:photos" })).toMatchObject({
      message: expect.stringContaining("already in progress"),
    });
  });

  it("SEO Autopilot's scheduled clients need the automation", async () => {
    await autopilotClients();
    expect(db.clientAccount.findMany.mock.calls[0][0].where).toMatchObject(
      featureClientWhere("automation:seo-autopilot"),
    );
  });

  it("the SEO Fixes tool list needs the tool", async () => {
    await autopilotClients({ includeDisabled: true });
    expect(db.clientAccount.findMany.mock.calls[0][0].where).toMatchObject(featureClientWhere("tool:seo-fixes"));
  });

  it("a blog run from Tools refuses a client without tool:content", async () => {
    agency(["tool:lsa"]);
    expect(await blogRunRefusal("c1")).toMatchObject({ ok: false });
  });
});
