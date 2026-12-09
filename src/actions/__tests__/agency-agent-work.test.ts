// The agent work actions: write guard, tenant lookup and the agent switch come before the lib call.
const portalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth: () => portalAuth() }));

const agencies: Record<string, { kind: string; features: string[] }> = {
  A: { kind: "WHITE_LABEL", features: ["tool:agents", "agent:content"] },
  B: { kind: "WHITE_LABEL", features: ["tool:agents", "agent:content", "agent:seo"] },
};
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { agency: { findUnique: jest.fn(async (a: { where: { id: string } }) => agencies[a.where.id] ?? null) } },
}));

// Agency A owns deliverable d1 (content) and d2 (seo, switched off for A) and proposal p1 (content).
const rows: Record<string, Record<string, { id: string; agentKey: string }>> = {
  deliverable: { d1: { id: "d1", agentKey: "content" }, d2: { id: "d2", agentKey: "seo" }, d3: { id: "d3", agentKey: "sonic" } },
  proposal: { p1: { id: "p1", agentKey: "content" } },
};
const find = (kind: string, agencyId: string) =>
  jest.fn(async (a: { where: { id: string } }) => (agencyId === "A" ? rows[kind][a.where.id] ?? null : null));
const tenantDb = jest.fn((agencyId: string) => ({
  agentDeliverable: { findFirst: find("deliverable", agencyId) },
  agentProposal: { findFirst: find("proposal", agencyId) },
}));
jest.mock("@/lib/tenant/db", () => ({ tenantDb: (id: string) => tenantDb(id) }));

const lib = {
  saveDeliverableToDrive: jest.fn(async () => ({ ok: true, url: "u" })),
  sendDeliverableToWordPress: jest.fn(async () => ({ ok: true, url: "u" })),
  acceptProposal: jest.fn(async () => ({ ok: true })),
  dismissProposal: jest.fn(async () => ({ ok: true })),
};
jest.mock("@/lib/agency-agents/deliver", () => ({
  saveDeliverableToDrive: (...a: unknown[]) => (lib.saveDeliverableToDrive as jest.Mock)(...a),
  sendDeliverableToWordPress: (...a: unknown[]) => (lib.sendDeliverableToWordPress as jest.Mock)(...a),
  acceptProposal: (...a: unknown[]) => (lib.acceptProposal as jest.Mock)(...a),
  dismissProposal: (...a: unknown[]) => (lib.dismissProposal as jest.Mock)(...a),
}));

import { acceptAgentProposal, dismissAgentProposal, saveAgentDeliverableToDrive, sendAgentDeliverableToWordPress } from "../agency-agent-work";

const staffA = { viewer: "agency", userId: "uA", agencyId: "A", agencyRole: "STAFF", canWrite: true };
const staffB = { viewer: "agency", userId: "uB", agencyId: "B", agencyRole: "STAFF", canWrite: true };
const memberA = { viewer: "team", userId: "t1", agencyId: "A", teamRole: "MEMBER", canWrite: false };

beforeEach(() => jest.clearAllMocks());

describe("agent work actions", () => {
  it("call the lib with the session's agency and user", async () => {
    portalAuth.mockResolvedValue(staffA);
    expect(await saveAgentDeliverableToDrive("d1")).toEqual({ ok: true, url: "u" });
    expect(lib.saveDeliverableToDrive).toHaveBeenCalledWith("A", "d1");
    await sendAgentDeliverableToWordPress("d1");
    expect(lib.sendDeliverableToWordPress).toHaveBeenCalledWith("A", "d1");
    await acceptAgentProposal("p1");
    expect(lib.acceptProposal).toHaveBeenCalledWith("A", "p1", "uA");
    await dismissAgentProposal("p1");
    expect(lib.dismissProposal).toHaveBeenCalledWith("A", "p1", "uA");
  });

  it("a read-only team MEMBER is refused before any lookup", async () => {
    portalAuth.mockResolvedValue(memberA);
    expect(await saveAgentDeliverableToDrive("d1")).toEqual({ ok: false, error: "Only admins and managers can change this" });
    expect(await acceptAgentProposal("p1")).toEqual({ ok: false, error: "Only admins and managers can change this" });
    expect(tenantDb).not.toHaveBeenCalled();
  });

  it("agency B gets Not found. for agency A's rows, and the lib is never called", async () => {
    portalAuth.mockResolvedValue(staffB);
    expect(await saveAgentDeliverableToDrive("d1")).toEqual({ ok: false, error: "Not found." });
    expect(await sendAgentDeliverableToWordPress("d1")).toEqual({ ok: false, error: "Not found." });
    expect(await acceptAgentProposal("p1")).toEqual({ ok: false, error: "Not found." });
    expect(await dismissAgentProposal("p1")).toEqual({ ok: false, error: "Not found." });
    expect(tenantDb).toHaveBeenCalledWith("B");
    for (const fn of Object.values(lib)) expect(fn).not.toHaveBeenCalled();
  });

  it("the row's agent must be on for the agency, and Sonic is never accepted", async () => {
    portalAuth.mockResolvedValue(staffA);
    expect(await saveAgentDeliverableToDrive("d2")).toEqual({ ok: false, error: "This agent is off for this agency." });
    expect(await saveAgentDeliverableToDrive("d3")).toEqual({ ok: false, error: "This agent isn't available yet." });
    agencies.A.features = [];
    expect(await acceptAgentProposal("p1")).toEqual({ ok: false, error: "AI agents are off for this agency." });
    agencies.A.features = ["tool:agents", "agent:content"];
    expect(lib.saveDeliverableToDrive).not.toHaveBeenCalled();
    expect(lib.acceptProposal).not.toHaveBeenCalled();
  });
});
