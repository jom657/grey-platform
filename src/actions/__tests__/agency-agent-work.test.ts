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
const rows: Record<string, Record<string, { id: string; agentKey: string; clientAccountId?: string }>> = {
  deliverable: { d1: { id: "d1", agentKey: "content" }, d2: { id: "d2", agentKey: "seo" }, d3: { id: "d3", agentKey: "sonic" } },
  proposal: {
    p1: { id: "p1", agentKey: "content" },
    a1: { id: "a1", agentKey: "content", clientAccountId: "c1" },
    a2: { id: "a2", agentKey: "seo", clientAccountId: "c1" },
  },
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

const revalidatePath = jest.fn();
jest.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));

const run = {
  approveAction: jest.fn(async () => ({ ok: true, status: "DONE", url: null, note: "Done." })),
  editAction: jest.fn(async () => ({ ok: true, version: 1 })),
  dismissAction: jest.fn(async () => ({ ok: true })),
  cancelActionSchedule: jest.fn(async () => ({ ok: true, status: "DONE", url: null, note: "Schedule cancelled." })),
};
jest.mock("@/lib/agency-agents/actions/run", () => ({
  approveAction: (...a: unknown[]) => (run.approveAction as jest.Mock)(...a),
  editAction: (...a: unknown[]) => (run.editAction as jest.Mock)(...a),
  dismissAction: (...a: unknown[]) => (run.dismissAction as jest.Mock)(...a),
  cancelActionSchedule: (...a: unknown[]) => (run.cancelActionSchedule as jest.Mock)(...a),
}));

import {
  acceptAgentProposal,
  approveAgentAction,
  cancelAgentActionSchedule,
  dismissAgentAction,
  dismissAgentProposal,
  editAgentAction,
  saveAgentDeliverableToDrive,
  sendAgentDeliverableToWordPress,
} from "../agency-agent-work";
import { TEAM_READ_ONLY } from "@/lib/portal/write-guard";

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

describe("agent action actions", () => {
  const actions = [
    ["approveAgentAction", () => approveAgentAction("a1", 0, { fields: ["description"] })],
    ["editAgentAction", () => editAgentAction("a1", { title: "T" }, 0)],
    ["dismissAgentAction", () => dismissAgentAction("a1")],
    ["cancelAgentActionSchedule", () => cancelAgentActionSchedule("a1")],
  ] as const;

  it("call the lib with the session's agency and user, then refresh the client page", async () => {
    portalAuth.mockResolvedValue(staffA);
    expect(await approveAgentAction("a1", 0, { fields: ["description"] })).toEqual({ ok: true, status: "DONE", url: null, note: "Done." });
    expect(run.approveAction).toHaveBeenCalledWith("A", "a1", "uA", 0, { fields: ["description"] });
    expect(await editAgentAction("a1", { title: "T" }, 0)).toEqual({ ok: true, version: 1 });
    expect(run.editAction).toHaveBeenCalledWith("A", "a1", "uA", { title: "T" }, 0);
    await dismissAgentAction("a1");
    expect(run.dismissAction).toHaveBeenCalledWith("A", "a1", "uA");
    await cancelAgentActionSchedule("a1");
    expect(run.cancelActionSchedule).toHaveBeenCalledWith("A", "a1", "uA");
    expect(revalidatePath).toHaveBeenCalledTimes(4);
    expect(revalidatePath).toHaveBeenCalledWith("/portal/clients/c1");
  });

  it("a revalidate outside a request doesn't fail the action", async () => {
    portalAuth.mockResolvedValue(staffA);
    revalidatePath.mockImplementationOnce(() => {
      throw new Error("outside a request");
    });
    expect(await dismissAgentAction("a1")).toEqual({ ok: true });
  });

  it("MEMBER viewer can't approve", async () => {
    portalAuth.mockResolvedValue(memberA);
    for (const [, call] of actions) expect(await call()).toEqual({ ok: false, error: TEAM_READ_ONLY });
    expect(tenantDb).not.toHaveBeenCalled();
    for (const fn of Object.values(run)) expect(fn).not.toHaveBeenCalled();
  });

  it("agency B can't approve, edit, dismiss or cancel agency A's action", async () => {
    portalAuth.mockResolvedValue(staffB);
    for (const [, call] of actions) expect(await call()).toEqual({ ok: false, error: "Not found." });
    expect(tenantDb).toHaveBeenCalledWith("B");
    for (const fn of Object.values(run)) expect(fn).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("agent switched off blocks approval", async () => {
    portalAuth.mockResolvedValue(staffA);
    expect(await approveAgentAction("a2", 0)).toEqual({ ok: false, error: "This agent is off for this agency." });
    agencies.A.features = ["agent:content"];
    expect(await approveAgentAction("a1", 0)).toEqual({ ok: false, error: "AI agents are off for this agency." });
    expect(await editAgentAction("a1", {}, 0)).toEqual({ ok: false, error: "AI agents are off for this agency." });
    agencies.A.features = ["tool:agents", "agent:content"];
    for (const fn of Object.values(run)) expect(fn).not.toHaveBeenCalled();
  });

  it("approve passes on the version the card showed", async () => {
    portalAuth.mockResolvedValue(staffA);
    await approveAgentAction("a1", 3);
    expect(run.approveAction).toHaveBeenCalledWith("A", "a1", "uA", 3, undefined);
  });

  it("cancelling a schedule still works with the agent or AI agents switched off", async () => {
    portalAuth.mockResolvedValue(staffA);
    // a2's agent (seo) is off for agency A; then AI agents are off altogether.
    expect(await cancelAgentActionSchedule("a2")).toEqual({ ok: true, status: "DONE", url: null, note: "Schedule cancelled." });
    agencies.A.features = [];
    expect(await cancelAgentActionSchedule("a1")).toEqual({ ok: true, status: "DONE", url: null, note: "Schedule cancelled." });
    agencies.A.features = ["tool:agents", "agent:content"];
    expect(run.cancelActionSchedule).toHaveBeenNthCalledWith(1, "A", "a2", "uA");
    expect(run.cancelActionSchedule).toHaveBeenNthCalledWith(2, "A", "a1", "uA");
    // Still tenant-only: agency B gets Not found., and a bad id never reaches a lookup.
    portalAuth.mockResolvedValue(staffB);
    expect(await cancelAgentActionSchedule("a2")).toEqual({ ok: false, error: "Not found." });
    expect(await cancelAgentActionSchedule("")).toEqual({ ok: false, error: "Not found." });
    expect(run.cancelActionSchedule).toHaveBeenCalledTimes(2);
  });

  it("a bad id is Not found before any lookup", async () => {
    portalAuth.mockResolvedValue(staffA);
    expect(await approveAgentAction("", 0)).toEqual({ ok: false, error: "Not found." });
    expect(await approveAgentAction("x".repeat(65), 0)).toEqual({ ok: false, error: "Not found." });
    expect(run.approveAction).not.toHaveBeenCalled();
  });
});
