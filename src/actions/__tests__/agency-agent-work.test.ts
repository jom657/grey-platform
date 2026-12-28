// The agent work actions: write guard, tenant lookup and the agent switch come before the lib call.
const portalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth: () => portalAuth() }));

const agencies: Record<string, { kind: string; features: string[] }> = {};
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { agency: { findUnique: jest.fn(async (a: { where: { id: string } }) => agencies[a.where.id] ?? null) } },
}));

// Agency A's rows. Ids ending in T are our team's own work on agency A. old* come from an old per-agent chat.
type Row = Record<string, unknown>;
const chatOf = (agentKey: string, access: string) => ({ agentKey, access, clientAccountId: "c1" });
const ROWS: Record<string, Row[]> = {
  agentDeliverable: [
    { id: "d1", agentKey: "assistant", access: "AGENCY", clientAccountId: "c1" },
    { id: "oldD", agentKey: "seo", access: "AGENCY", clientAccountId: "c1" },
    { id: "dT", agentKey: "assistant", access: "TEAM", clientAccountId: "c1" },
  ],
  agentProposal: [
    { id: "p1", kind: "TASK", agentKey: "assistant", access: "AGENCY", clientAccountId: "c1" },
    { id: "oldP", kind: "TASK", agentKey: "content", access: "AGENCY", clientAccountId: "c1" },
    { id: "pT", kind: "TASK", agentKey: "assistant", access: "TEAM", clientAccountId: "c1" },
    { id: "a1", kind: "ACTION", agentKey: "assistant", access: "AGENCY", clientAccountId: "c1" },
    { id: "oldA", kind: "ACTION", agentKey: "ads", access: "AGENCY", clientAccountId: "c1" },
    { id: "aT", kind: "ACTION", agentKey: "assistant", access: "TEAM", clientAccountId: "c1" },
  ],
  agentChatMessage: [
    { id: "m1", chat: chatOf("assistant", "AGENCY") },
    { id: "oldM", chat: chatOf("seo", "AGENCY") },
    { id: "mT", chat: chatOf("assistant", "TEAM") },
  ],
};
/** Every filter in `where` must equal the row's value, relation filters included. */
const matches = (row: Row, where: Row): boolean =>
  Object.entries(where).every(([k, v]) => (v && typeof v === "object" ? matches((row[k] ?? {}) as Row, v as Row) : row[k] === v));
// Only lookups: a write through here would throw.
const tenantDb = jest.fn((agencyId: string) =>
  Object.fromEntries(
    Object.entries(ROWS).map(([model, rows]) => [
      model,
      { findFirst: async (a: { where: Row }) => (agencyId === "A" ? (rows.find((r) => matches(r, a.where)) ?? null) : null) },
    ]),
  ),
);
jest.mock("@/lib/tenant/db", () => ({ tenantDb: (id: string) => tenantDb(id) }));

const lib = {
  saveDeliverableToDrive: jest.fn(async () => ({ ok: true, url: "u" })),
  saveLargeFileToDrive: jest.fn(async () => ({ ok: true, url: "u" })),
  sendDeliverableToWordPress: jest.fn(async () => ({ ok: true, url: "u" })),
  acceptProposal: jest.fn(async () => ({ ok: true })),
  dismissProposal: jest.fn(async () => ({ ok: true })),
};
jest.mock("@/lib/agency-agents/deliver", () => ({
  saveDeliverableToDrive: (...a: unknown[]) => (lib.saveDeliverableToDrive as jest.Mock)(...a),
  saveLargeFileToDrive: (...a: unknown[]) => (lib.saveLargeFileToDrive as jest.Mock)(...a),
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
  saveAgentLargeFileToDrive,
  sendAgentDeliverableToWordPress,
} from "../agency-agent-work";
import * as work from "../agency-agent-work";
import { TEAM_READ_ONLY } from "@/lib/portal/write-guard";

const staffA = { viewer: "agency", userId: "uA", agencyId: "A", agencyRole: "STAFF", canWrite: true };
const staffB = { viewer: "agency", userId: "uB", agencyId: "B", agencyRole: "STAFF", canWrite: true };
const memberA = { viewer: "team", userId: "t1", agencyId: "A", teamRole: "MEMBER", canWrite: false };

const adminInA = { viewer: "team", userId: "t2", agencyId: "A", teamRole: "ADMIN", canWrite: true };

const libCalls = () => [...Object.values(lib), ...Object.values(run)].flatMap((fn) => (fn as jest.Mock).mock.calls);

beforeEach(() => {
  jest.clearAllMocks();
  agencies.A = { kind: "WHITE_LABEL", features: ["tool:agents"] };
  agencies.B = { kind: "WHITE_LABEL", features: ["tool:agents"] };
});

// Every action in agency-agent-work.ts, with an agency row, an old per-agent row and a team row.
const ACTIONS: [string, (id: string, ...extra: unknown[]) => Promise<unknown>, { agency: string; old: string; team: string }][] = [
  ["saveAgentDeliverableToDrive", saveAgentDeliverableToDrive, { agency: "d1", old: "oldD", team: "dT" }],
  ["sendAgentDeliverableToWordPress", sendAgentDeliverableToWordPress, { agency: "d1", old: "oldD", team: "dT" }],
  ["saveAgentLargeFileToDrive", (id) => saveAgentLargeFileToDrive(id, "site.zip"), { agency: "m1", old: "oldM", team: "mT" }],
  ["acceptAgentProposal", acceptAgentProposal, { agency: "p1", old: "oldP", team: "pT" }],
  ["dismissAgentProposal", dismissAgentProposal, { agency: "p1", old: "oldP", team: "pT" }],
  ["approveAgentAction", (id) => approveAgentAction(id, 0), { agency: "a1", old: "oldA", team: "aT" }],
  ["editAgentAction", (id) => editAgentAction(id, { title: "T" }, 0), { agency: "a1", old: "oldA", team: "aT" }],
  ["dismissAgentAction", dismissAgentAction, { agency: "a1", old: "oldA", team: "aT" }],
  ["cancelAgentActionSchedule", cancelAgentActionSchedule, { agency: "a1", old: "oldA", team: "aT" }],
];

describe("who may act on agent work", () => {
  it("covers every exported action", () => {
    expect(ACTIONS.map(([name]) => name).sort()).toEqual(Object.keys(work).sort());
  });

  describe.each(ACTIONS)("%s", (_name, call, ids) => {
    const refused = { ok: false, error: "Not found." };

    it('an agency user gets "Not found." for TEAM work of their own agency, like a missing id', async () => {
      portalAuth.mockResolvedValue(staffA);
      expect(await call(ids.team)).toEqual(refused);
      // Also with AI agents off: never the switch's message, which would show the row exists.
      agencies.A.features = [];
      expect(await call(ids.team)).toEqual(refused);
      expect(await call("missing")).toEqual(refused);
      expect(libCalls()).toEqual([]);
      expect(revalidatePath).not.toHaveBeenCalled();
    });

    it('agency B gets "Not found." for agency A\'s work', async () => {
      portalAuth.mockResolvedValue(staffB);
      expect(await call(ids.agency)).toEqual(refused);
      expect(await call(ids.team)).toEqual(refused);
      expect(tenantDb).toHaveBeenCalledWith("B");
      expect(libCalls()).toEqual([]);
    });

    it("the level comes from the viewer: input cannot set it", async () => {
      portalAuth.mockResolvedValue(staffA);
      expect(await call(ids.team, { access: "TEAM", viewer: "team" })).toEqual(refused);
      expect(await call({ id: ids.team, access: "TEAM" } as unknown as string)).toEqual(refused);
      expect(libCalls()).toEqual([]);
    });

    it("an agency user and an admin can act on AGENCY work, old per-agent work included", async () => {
      for (const me of [staffA, adminInA]) {
        portalAuth.mockResolvedValue(me);
        expect(await call(ids.agency)).toMatchObject({ ok: true });
        expect(await call(ids.old)).toMatchObject({ ok: true });
      }
      // The lib gets the agency and the id, never a level.
      expect(libCalls().map((c) => c.slice(0, 2))).toEqual([["A", ids.agency], ["A", ids.old], ["A", ids.agency], ["A", ids.old]]);
      expect(JSON.stringify(libCalls())).not.toMatch(/TEAM|AGENCY/);
    });

    it("an admin can act on TEAM work, with AI agents off for the agency too", async () => {
      agencies.A.features = [];
      portalAuth.mockResolvedValue(adminInA);
      expect(await call(ids.team)).toMatchObject({ ok: true });
      expect(libCalls()).toHaveLength(1);
    });

    it("a member is refused on both levels, before any lookup", async () => {
      portalAuth.mockResolvedValue(memberA);
      for (const id of [ids.agency, ids.team]) expect(await call(id)).toEqual({ ok: false, error: TEAM_READ_ONLY });
      expect(tenantDb).not.toHaveBeenCalled();
      expect(libCalls()).toEqual([]);
    });
  });
});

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

  it("AGENCY work needs AI agents on for the agency, whoever acts", async () => {
    agencies.A.features = [];
    for (const me of [staffA, adminInA]) {
      portalAuth.mockResolvedValue(me);
      for (const [name, call, ids] of ACTIONS) {
        // Cancelling only stops something, so it works with the switch off (tested below).
        if (name === "cancelAgentActionSchedule") continue;
        expect([name, await call(ids.agency)]).toEqual([name, { ok: false, error: "AI agents are off for this agency." }]);
      }
    }
    expect(libCalls()).toEqual([]);
  });
});

describe("agent action actions", () => {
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

  it("approve passes on the version the card showed", async () => {
    portalAuth.mockResolvedValue(staffA);
    await approveAgentAction("a1", 3);
    expect(run.approveAction).toHaveBeenCalledWith("A", "a1", "uA", 3, undefined);
  });

  it("cancelling a schedule still works with AI agents switched off", async () => {
    portalAuth.mockResolvedValue(staffA);
    agencies.A.features = [];
    expect(await cancelAgentActionSchedule("a1")).toEqual({ ok: true, status: "DONE", url: null, note: "Schedule cancelled." });
    expect(run.cancelActionSchedule).toHaveBeenCalledWith("A", "a1", "uA");
    // Only an action has a schedule, and a bad id never reaches a lookup.
    expect(await cancelAgentActionSchedule("p1")).toEqual({ ok: false, error: "Not found." });
    expect(await cancelAgentActionSchedule("")).toEqual({ ok: false, error: "Not found." });
    expect(run.cancelActionSchedule).toHaveBeenCalledTimes(1);
  });

  it("a bad id is Not found before any lookup", async () => {
    portalAuth.mockResolvedValue(staffA);
    expect(await approveAgentAction("", 0)).toEqual({ ok: false, error: "Not found." });
    expect(await approveAgentAction("x".repeat(65), 0)).toEqual({ ok: false, error: "Not found." });
    expect(run.approveAction).not.toHaveBeenCalled();
  });
});
