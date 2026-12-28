/** @jest-environment node */
// The agent chat actions (src/actions/agency-agent-chat.ts) against an in-memory tenantDb that
// scopes every model to its agency like the real one: a chat by its agencyId, messages and files
// by their chat, clients by agencyId, deliverables and proposals by their client.

type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

const portalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth: () => portalAuth() }));

const agencies: Record<string, { kind: string; features: string[] }> = {};
const wpConfigs: Row[] = [];
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    agency: { findUnique: jest.fn(async (a: { where: { id: string } }) => agencies[a.where.id] ?? null) },
    blogAutomationConfig: {
      findMany: jest.fn(async (a: { where: { clientAccountId: { in: string[] } } }) =>
        wpConfigs.filter((c) => a.where.clientAccountId.in.includes(c.clientAccountId as string)),
      ),
    },
  },
}));

const enqueueAgentRun = jest.fn();
jest.mock("@/lib/agency-agents/queue", () => ({ enqueueAgentRun: (...a: unknown[]) => enqueueAgentRun(...a) }));
const agentRunCapBlock = jest.fn();
const agentUsageSummary = jest.fn();
const teamAgentUsage = jest.fn();
jest.mock("@/lib/agency-agents/usage", () => ({
  agentRunCapBlock: (...a: unknown[]) => agentRunCapBlock(...a),
  agentUsageSummary: (...a: unknown[]) => agentUsageSummary(...a),
  teamAgentUsage: (...a: unknown[]) => teamAgentUsage(...a),
  usageMonth: () => "2026-12",
}));
const agencyDataSpend = jest.fn();
jest.mock("@/lib/agency-agents/data-spend", () => ({ agencyDataSpend: (...a: unknown[]) => agencyDataSpend(...a) }));
const agencyUsageReport = jest.fn();
jest.mock("@/lib/ai-usage/report", () => ({
  agencyUsageReport: (...a: unknown[]) => agencyUsageReport(...a),
  withoutCost: jest.requireActual("@/lib/ai-usage/report").withoutCost,
}));
const broadcast = jest.fn();
jest.mock("@/lib/agents/skills/run-broadcaster", () => ({ broadcastRunEvent: (...a: unknown[]) => broadcast(...a) }));

// ---- in-memory tenant store -------------------------------------------------------------------

const db: Record<string, Row[]> = {};
let seq = 0;

function reset() {
  for (const k of ["clientAccount", "agentChat", "agentChatMessage", "agentFile", "agentDeliverable", "agentProposal"]) db[k] = [];
  for (const k of Object.keys(agencies)) delete agencies[k];
  wpConfigs.length = 0;
  seq = 0;
}

const val = (v: unknown) => (v instanceof Date ? v.getTime() : v);

function matches(row: Row, where: Where | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, cond]) => {
    if (k === "OR") return (cond as Where[]).some((w) => matches(row, w));
    if (k === "AND") return (cond as Where[]).every((w) => matches(row, w));
    // A filter on the row's chat (visibleInChat).
    if (k === "chat") return matches(db.agentChat.find((c) => c.id === row.chatId) ?? {}, cond as Where);
    const v = row[k];
    if (cond === null) return v === null || v === undefined;
    if (cond && typeof cond === "object" && !(cond instanceof Date)) {
      const c = cond as { in?: unknown[]; lt?: Date; not?: unknown };
      if (c.in) return c.in.includes(v);
      if (c.lt) return v !== null && v !== undefined && (val(v) as number) < c.lt.getTime();
      if ("not" in c) return v !== c.not;
      // Never ignore a filter this fake doesn't know: a dropped filter must show up as a failure.
      throw new Error(`The fake tenantDb doesn't know the filter on ${k}`);
    }
    return val(v) === val(cond);
  });
}

function agencyOf(model: string, row: Row): string | undefined {
  const find = (m: string, id: unknown) => db[m].find((r) => r.id === id);
  switch (model) {
    case "clientAccount":
    case "agentChat":
      return row.agencyId as string;
    case "agentChatMessage":
    case "agentFile":
      return find("agentChat", row.chatId)?.agencyId as string | undefined;
    default:
      return find("clientAccount", row.clientAccountId)?.agencyId as string | undefined;
  }
}

function withRelations(row: Row, select: Row | undefined): Row {
  const out = { ...row };
  if (select && "clientAccount" in select) {
    const c = db.clientAccount.find((r) => r.id === row.clientAccountId);
    out.clientAccount = c ? { businessName: c.businessName } : null;
  }
  if (select && !("data" in select)) delete out.data;
  return out;
}

function sortRows(rows: Row[], orderBy: unknown): Row[] {
  const order = (Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : []) as Record<string, "asc" | "desc">[];
  return [...rows].sort((a, b) => {
    for (const o of order) {
      const [k, dir] = Object.entries(o)[0];
      const x = val(a[k]) as number | string;
      const y = val(b[k]) as number | string;
      if (x < y) return dir === "asc" ? -1 : 1;
      if (x > y) return dir === "asc" ? 1 : -1;
    }
    return 0;
  });
}

function fakeTenantDb(agencyId: string) {
  const model = (name: string) => {
    const scoped = (where?: Where) => db[name].filter((r) => agencyOf(name, r) === agencyId && matches(r, where));
    return {
      findFirst: async (a: { where?: Where; orderBy?: unknown; select?: Row } = {}) => {
        const r = sortRows(scoped(a.where), a.orderBy)[0];
        return r ? withRelations(r, a.select) : null;
      },
      findMany: async (a: { where?: Where; orderBy?: unknown; take?: number; select?: Row } = {}) =>
        sortRows(scoped(a.where), a.orderBy)
          .slice(0, a.take ?? Infinity)
          .map((r) => withRelations(r, a.select)),
      count: async (a: { where?: Where } = {}) => scoped(a.where).length,
      create: async (a: { data: Row }) => {
        const row: Row = { id: `${name}-${++seq}`, createdAt: new Date(), updatedAt: new Date(), ...a.data };
        if (name === "agentChat" && row.agencyId !== agencyId) throw new Error("A chat can only be created for this agency");
        if (name === "agentChat" && row.clientAccountId && agencyOf("clientAccount", db.clientAccount.find((c) => c.id === row.clientAccountId) ?? {}) !== agencyId) {
          throw new Error("ClientAccount doesn't belong to this agency");
        }
        if (name !== "agentChat" && agencyOf(name, row) !== agencyId) throw new Error(`${name} parent doesn't belong to this agency`);
        db[name].push(row);
        return { id: row.id };
      },
      update: async (a: { where: Where; data: Row }) => {
        const r = scoped(a.where)[0];
        if (!r) throw new Error("Record to update not found");
        Object.assign(r, a.data);
        return { id: r.id };
      },
      updateMany: async (a: { where: Where; data: Row }) => {
        const rows = scoped(a.where);
        for (const r of rows) Object.assign(r, a.data);
        return { count: rows.length };
      },
    };
  };
  const client = {
    clientAccount: model("clientAccount"),
    agentChat: model("agentChat"),
    agentChatMessage: model("agentChatMessage"),
    agentFile: model("agentFile"),
    agentDeliverable: model("agentDeliverable"),
    agentProposal: model("agentProposal"),
    $transaction: async (fn: (tx: unknown) => unknown) => fn(client),
  };
  return client;
}
const tenantDb = jest.fn((agencyId: string) => fakeTenantDb(agencyId));
jest.mock("@/lib/tenant/db", () => ({ tenantDb: (id: string) => tenantDb(id) }));

import {
  createAgentChat,
  getAgentChat,
  getAgentUsage,
  listAgentChats,
  listClientDeliverables,
  sendAgentMessage,
  stopAgentRun,
} from "@/actions/agency-agent-chat";
import { TEAM_READ_ONLY } from "@/lib/portal/write-guard";
import { registerRun, unregisterRun } from "@/lib/agency-agents/run-registry";
import { STALE_QUEUED_ERROR, STALE_RUN_ERROR, chatTitleFrom } from "@/lib/agency-agents/chat-read";
import type { ChatView, DeliverableView } from "@/lib/agency-agents/chat-read";

const staffB = { viewer: "agency", userId: "uB", agencyId: "B", agencyRole: "STAFF", canWrite: true };
const staffA = { viewer: "agency", userId: "uA", agencyId: "A", agencyRole: "STAFF", canWrite: true };
const memberInA = { viewer: "team", userId: "m1", agencyId: "A", teamRole: "MEMBER", canWrite: false };
const managerInA = { viewer: "team", userId: "g1", agencyId: "A", teamRole: "MANAGER", canWrite: true };
const adminInA = { viewer: "team", userId: "d1", agencyId: "A", teamRole: "ADMIN", canWrite: true };
const ON = ["tool:agents"];

const savedEnv = { mode: process.env.OUTBOUND_MODE, agents: process.env.AGENTS };

function seed() {
  agencies.A = { kind: "CUSTOMER", features: ON };
  agencies.B = { kind: "CUSTOMER", features: ON };
  db.clientAccount.push({ id: "cA", agencyId: "A", businessName: "Acme Plumbing", brain: null });
  db.clientAccount.push({ id: "cB", agencyId: "B", businessName: "Bravo Roofing", brain: null });
  db.agentChat.push({ id: "chatA", agencyId: "A", clientAccountId: "cA", agentKey: "assistant", access: "AGENCY", title: "New chat", createdById: "uA", createdAt: new Date(), updatedAt: new Date() });
  db.agentChat.push({ id: "chatB", agencyId: "B", clientAccountId: "cB", agentKey: "assistant", access: "AGENCY", title: "New chat", createdById: "uB", createdAt: new Date(), updatedAt: new Date() });
  // Our team's own chat about agency A's client.
  db.agentChat.push({ id: "chatT", agencyId: "A", clientAccountId: "cA", agentKey: "assistant", access: "TEAM", title: "Team notes", createdById: "g1", createdAt: new Date(), updatedAt: new Date(Date.now() - 5000) });
}

function isError<T>(r: T | { error: string }): r is { error: string } {
  return !!r && typeof r === "object" && "error" in r;
}

beforeEach(() => {
  jest.clearAllMocks();
  reset();
  seed();
  portalAuth.mockResolvedValue(staffA);
  agentRunCapBlock.mockResolvedValue(null);
  enqueueAgentRun.mockResolvedValue(undefined);
  process.env.OUTBOUND_MODE = "off";
  process.env.AGENTS = "on";
});

afterAll(() => {
  if (savedEnv.mode === undefined) delete process.env.OUTBOUND_MODE;
  else process.env.OUTBOUND_MODE = savedEnv.mode;
  if (savedEnv.agents === undefined) delete process.env.AGENTS;
  else process.env.AGENTS = savedEnv.agents;
});

describe("sendAgentMessage refusals", () => {
  it("refuses a read-only team MEMBER and writes nothing", async () => {
    portalAuth.mockResolvedValue(memberInA);
    expect(await sendAgentMessage({ chatId: "chatA", text: "Hi" })).toEqual({ error: TEAM_READ_ONLY });
    expect(db.agentChatMessage).toHaveLength(0);
    expect(enqueueAgentRun).not.toHaveBeenCalled();
  });

  it("refuses with AGENTS unset under OUTBOUND_MODE=off", async () => {
    delete process.env.AGENTS;
    expect(await sendAgentMessage({ chatId: "chatA", text: "Hi" })).toEqual({ error: "Agents are not running right now." });
    expect(db.agentChatMessage).toHaveLength(0);
    expect(enqueueAgentRun).not.toHaveBeenCalled();
  });

  it("refuses a second send while a reply is QUEUED", async () => {
    const first = await sendAgentMessage({ chatId: "chatA", text: "Write a plan" });
    expect(isError(first)).toBe(false);
    expect(await sendAgentMessage({ chatId: "chatA", text: "And another" })).toEqual({ error: "This chat is already running." });
    expect(db.agentChatMessage).toHaveLength(2);
    expect(enqueueAgentRun).toHaveBeenCalledTimes(1);
  });

  it("gives agency B's chat id the same not-found error as a missing id", async () => {
    const foreign = await sendAgentMessage({ chatId: "chatB", text: "Hi" });
    const missing = await sendAgentMessage({ chatId: "nope", text: "Hi" });
    expect(foreign).toEqual({ error: "Not found." });
    expect(missing).toEqual(foreign);
    expect(db.agentChatMessage).toHaveLength(0);
  });

  it("an agency chat needs AI agents on for the agency, whoever sends", async () => {
    agencies.A.features = [];
    for (const me of [staffA, adminInA]) {
      portalAuth.mockResolvedValue(me);
      expect(await sendAgentMessage({ chatId: "chatA", text: "Hi" })).toEqual({ error: "AI agents are off for this agency." });
    }
    expect(db.agentChatMessage).toHaveLength(0);
  });

  it("refuses when the monthly cap is reached", async () => {
    agentRunCapBlock.mockResolvedValue("Your agency has used this month's agent runs.");
    for (const me of [staffA, adminInA]) {
      portalAuth.mockResolvedValue(me);
      expect(await sendAgentMessage({ chatId: "chatA", text: "Hi" })).toEqual({ error: "Your agency has used this month's agent runs." });
    }
    expect(agentRunCapBlock).toHaveBeenCalledWith("A");
    expect(db.agentChatMessage).toHaveLength(0);
  });

  it("a team chat ignores the agency's switch and its monthly cap", async () => {
    agencies.A.features = [];
    agentRunCapBlock.mockResolvedValue("Your agency has used this month's agent runs.");
    portalAuth.mockResolvedValue(managerInA);
    expect(isError(await sendAgentMessage({ chatId: "chatT", text: "Hi" }))).toBe(false);
    expect(agentRunCapBlock).not.toHaveBeenCalled();
  });

  it("refuses empty and over-long text", async () => {
    expect(isError(await sendAgentMessage({ chatId: "chatA", text: "   " }))).toBe(true);
    expect(isError(await sendAgentMessage({ chatId: "chatA", text: "x".repeat(8001) }))).toBe(true);
    expect(isError(await sendAgentMessage({ chatId: "chatA", text: "x".repeat(8000) }))).toBe(false);
  });
});

describe("sendAgentMessage happy path", () => {
  it("creates the USER row strictly before a QUEUED ASSISTANT row, names the chat and enqueues the reply", async () => {
    const r = await sendAgentMessage({ chatId: "chatA", text: "  Write a blog post about\nwater heaters in Austin for this month please  " });
    if (isError(r)) throw new Error(r.error);
    const [user, reply] = db.agentChatMessage;
    expect(user).toMatchObject({ chatId: "chatA", role: "USER", createdById: "uA" });
    expect(user.content).toBe("Write a blog post about\nwater heaters in Austin for this month please");
    expect(reply).toMatchObject({ chatId: "chatA", role: "ASSISTANT", status: "QUEUED" });
    expect((reply.createdAt as Date).getTime()).toBeGreaterThan((user.createdAt as Date).getTime());
    expect(r.messageId).toBe(reply.id);
    expect(enqueueAgentRun).toHaveBeenCalledWith(reply.id);
    expect(db.agentChat.find((c) => c.id === "chatA")?.title).toBe("Write a blog post about water heaters in Austin for this mon");
  });

  it("never cuts an emoji in half in the title", () => {
    const title = chatTitleFrom(`${"a".repeat(59)}😀 and more`);
    expect(Array.from(title)).toHaveLength(60);
    expect(title.endsWith("😀")).toBe(true);
  });

  it("keeps the title on later sends", async () => {
    db.agentChat[0].title = "First topic";
    db.agentChatMessage.push({ id: "old", chatId: "chatA", role: "USER", content: "First topic", createdAt: new Date(Date.now() - 60_000) });
    await sendAgentMessage({ chatId: "chatA", text: "Second" });
    expect(db.agentChat[0].title).toBe("First topic");
  });

  it("fails a reply running for over 30 minutes instead of refusing the send", async () => {
    const old = new Date(Date.now() - 31 * 60 * 1000);
    db.agentChatMessage.push({ id: "stuck", chatId: "chatA", role: "ASSISTANT", status: "RUNNING", startedAt: old, createdAt: old });
    expect(isError(await sendAgentMessage({ chatId: "chatA", text: "Try again" }))).toBe(false);
    expect(db.agentChatMessage[0]).toMatchObject({ status: "FAILED", error: STALE_RUN_ERROR });
  });

  it("a reply still waiting its turn after 31 minutes keeps its place", async () => {
    const old = new Date(Date.now() - 31 * 60 * 1000);
    db.agentChatMessage.push({ id: "waiting", chatId: "chatA", role: "ASSISTANT", status: "QUEUED", createdAt: old });
    expect(await sendAgentMessage({ chatId: "chatA", text: "Try again" })).toEqual({ error: "This chat is already running." });
    expect(db.agentChatMessage).toHaveLength(1);
    expect(db.agentChatMessage[0]).toMatchObject({ status: "QUEUED" });
  });

  it("fails a reply that waited over 2 hours instead of refusing the send", async () => {
    const old = new Date(Date.now() - 121 * 60 * 1000);
    db.agentChatMessage.push({ id: "waited", chatId: "chatA", role: "ASSISTANT", status: "QUEUED", createdAt: old });
    expect(isError(await sendAgentMessage({ chatId: "chatA", text: "Try again" }))).toBe(false);
    expect(db.agentChatMessage[0]).toMatchObject({ status: "FAILED", error: STALE_QUEUED_ERROR });
  });

  it("lets a team MANAGER send in the agency's portal", async () => {
    portalAuth.mockResolvedValue(managerInA);
    expect(isError(await sendAgentMessage({ chatId: "chatA", text: "Hi" }))).toBe(false);
  });
});

describe("who may reach a chat", () => {
  const ACTIONS = [
    ["getAgentChat", (id: string) => getAgentChat(id)],
    ["sendAgentMessage", (id: string) => sendAgentMessage({ chatId: id, text: "Hi" })],
    ["stopAgentRun", (id: string) => stopAgentRun(id)],
  ] as const;

  describe.each(ACTIONS)("%s", (name, call) => {
    beforeEach(() => {
      // Each chat has a reply that has waited too long, so any bookkeeping on a refused chat shows.
      const old = new Date(Date.now() - 121 * 60 * 1000);
      for (const chatId of ["chatA", "chatB", "chatT"]) {
        db.agentChatMessage.push({ id: `r-${chatId}`, chatId, role: "ASSISTANT", content: "", status: "QUEUED", toolEvents: [], createdAt: old });
      }
    });

    async function expectHidden(id: string, run: (id: string) => Promise<unknown> = call) {
      const before = structuredClone(db);
      expect(await run(id)).toEqual({ error: "Not found." });
      expect(await run("nope")).toEqual({ error: "Not found." });
      expect(db).toEqual(before);
      expect(broadcast).not.toHaveBeenCalled();
      expect(enqueueAgentRun).not.toHaveBeenCalled();
    }

    it('an agency user gets "Not found." for a TEAM chat of their own agency, and nothing is touched', async () => {
      await expectHidden("chatT");
    });

    it('"Not found." comes before the switch, the cap and the worker message', async () => {
      agencies.A.features = [];
      agentRunCapBlock.mockResolvedValue("Cap reached.");
      delete process.env.AGENTS;
      await expectHidden("chatT");
    });

    it('agency B gets "Not found." for agency A\'s chats', async () => {
      portalAuth.mockResolvedValue(staffB);
      await expectHidden("chatA");
      await expectHidden("chatT");
    });

    it("the level comes from the viewer: input cannot set it", async () => {
      const extra = { access: "AGENCY", viewer: "team", teamRole: "ADMIN", canWrite: true };
      await expectHidden("chatT", (id) =>
        name === "sendAgentMessage"
          ? sendAgentMessage({ chatId: id, text: "Hi", ...extra })
          : (call as (id: string, extra: unknown) => Promise<unknown>)(id, extra),
      );
      // An id that isn't a plain string can't smuggle a filter in.
      expect(await call({ not: "x" } as unknown as string)).toEqual({ error: "Not found." });
    });

    it("an admin can write in an AGENCY chat and its level stays AGENCY", async () => {
      portalAuth.mockResolvedValue(adminInA);
      expect(isError(await call("chatA"))).toBe(false);
      expect(isError(await call("chatT"))).toBe(false);
      expect(db.agentChat.find((c) => c.id === "chatA")?.access).toBe("AGENCY");
      expect(db.agentChat.find((c) => c.id === "chatT")?.access).toBe("TEAM");
    });

    it("a member can use a TEAM chat", async () => {
      portalAuth.mockResolvedValue(memberInA);
      expect(isError(await call("chatT"))).toBe(false);
      expect(db.agentChatMessage.find((m) => m.id === "r-chatT")?.status).not.toBe("QUEUED");
    });
  });

  it.each(ACTIONS.slice(1))("%s: a member is refused in an AGENCY chat and nothing changes", async (_name, call) => {
    db.agentChatMessage.push({ id: "r1", chatId: "chatA", role: "ASSISTANT", status: "QUEUED", createdAt: new Date() });
    portalAuth.mockResolvedValue(memberInA);
    const before = structuredClone(db);
    expect(await call("chatA")).toEqual({ error: TEAM_READ_ONLY });
    expect(db).toEqual(before);
  });
});

describe("old chats", () => {
  it.each(["seo", "content", "ads"])('a message in an old "%s" chat is queued', async (agentKey) => {
    db.agentChat[0].agentKey = agentKey;
    const r = await sendAgentMessage({ chatId: "chatA", text: "Hi" });
    if (isError(r)) throw new Error(r.error);
    expect(enqueueAgentRun).toHaveBeenCalledWith(r.messageId);
    expect(db.agentChat[0].agentKey).toBe(agentKey);
  });
});

describe("createAgentChat", () => {
  const created = async (input: Record<string, unknown> = {}) => {
    const r = await createAgentChat({ clientAccountId: "cA", ...input });
    if (isError(r)) throw new Error(r.error);
    return db.agentChat.find((c) => c.id === r.chatId);
  };

  it("creates a client chat and an agency-level chat, titled New chat", async () => {
    expect(await created()).toMatchObject({ agencyId: "A", clientAccountId: "cA", agentKey: "assistant", access: "AGENCY", title: "New chat", createdById: "uA" });
    expect(await created({ clientAccountId: null })).toMatchObject({ agencyId: "A", clientAccountId: null, agentKey: "assistant", access: "AGENCY" });
  });

  it("the level and the agent come from the server: input cannot set them", async () => {
    expect(await created({ access: "TEAM", agentKey: "sonic" })).toMatchObject({ access: "AGENCY", agentKey: "assistant" });
    for (const me of [adminInA, managerInA, memberInA]) {
      portalAuth.mockResolvedValue(me);
      expect(await created({ access: "AGENCY", agentKey: "seo" })).toMatchObject({ access: "TEAM", agentKey: "assistant", createdById: me.userId });
    }
  });

  it("refuses a chat for another agency's client", async () => {
    for (const me of [staffA, memberInA]) {
      portalAuth.mockResolvedValue(me);
      expect(await createAgentChat({ clientAccountId: "cB" })).toEqual({ error: "Not found." });
    }
    expect(db.agentChat).toHaveLength(3);
  });

  it("with AI agents off, the agency is refused and our team isn't", async () => {
    agencies.A.features = [];
    expect(await createAgentChat({ clientAccountId: "cA" })).toEqual({ error: "AI agents are off for this agency." });
    expect(db.agentChat).toHaveLength(3);
    portalAuth.mockResolvedValue(memberInA);
    expect(await created()).toMatchObject({ access: "TEAM" });
  });

  it("asks a signed-out viewer to sign in", async () => {
    portalAuth.mockResolvedValue(null);
    expect(await createAgentChat({ clientAccountId: "cA" })).toEqual({ error: "Please sign in again." });
  });
});

describe("listAgentChats", () => {
  const ids = async (clientAccountId: string | null) => {
    const list = await listAgentChats({ clientAccountId });
    if (isError(list)) throw new Error(list.error);
    return list.map((c) => c.id);
  };
  const chat = (over: Row) =>
    db.agentChat.push({ agencyId: "A", clientAccountId: "cA", agentKey: "assistant", access: "AGENCY", title: "t", createdAt: new Date(), updatedAt: new Date(), ...over });

  it("holds one mixed list, newest first; an agency user sees AGENCY chats only", async () => {
    chat({ id: "old-seo", agentKey: "seo", updatedAt: new Date(Date.now() - 1000) });
    chat({ id: "old-content", agentKey: "content", updatedAt: new Date(Date.now() - 2000) });
    chat({ id: "old-ads", agentKey: "ads", updatedAt: new Date(Date.now() - 3000) });
    chat({ id: "agency-level", clientAccountId: null });
    chat({ id: "team-level", clientAccountId: null, access: "TEAM", updatedAt: new Date(Date.now() - 1000) });
    expect(await ids("cA")).toEqual(["chatA", "old-seo", "old-content", "old-ads"]);
    expect(await ids(null)).toEqual(["agency-level"]);
    for (const me of [adminInA, memberInA]) {
      portalAuth.mockResolvedValue(me);
      expect(await ids("cA")).toEqual(["chatA", "old-seo", "old-content", "old-ads", "chatT"]);
      expect(await ids(null)).toEqual(["agency-level", "team-level"]);
    }
  });

  it("says each chat's level", async () => {
    portalAuth.mockResolvedValue(memberInA);
    const list = await listAgentChats({ clientAccountId: "cA" });
    if (isError(list)) throw new Error(list.error);
    expect(list.map((c) => [c.id, c.access])).toEqual([["chatA", "AGENCY"], ["chatT", "TEAM"]]);
  });

  it("an agency user's list and open chat carry no `access` key at all", async () => {
    db.agentDeliverable.push({ id: "d1", clientAccountId: "cA", chatId: "chatA", agentKey: "seo", access: "AGENCY", kind: "PLAN", title: "P", body: "", files: [], driveFileId: null, wordpressPostId: null, messageId: "r1", createdAt: new Date() });
    db.agentChatMessage.push({ id: "r1", chatId: "chatA", role: "ASSISTANT", content: "", status: "DONE", toolEvents: [], createdAt: new Date() });
    const read = async () => JSON.stringify([await listAgentChats({ clientAccountId: "cA" }), await getAgentChat("chatA"), await listClientDeliverables("cA")]);
    const mine = await read();
    expect(mine).toContain('"d1"');
    expect(mine).not.toMatch(/"access"|"AGENCY"|"TEAM"/);
    portalAuth.mockResolvedValue(memberInA);
    // Two chats listed, the open chat's own two, its saved work, and the client's saved work.
    expect((await read()).match(/"access"/g)).toHaveLength(6);
  });

  it("newer team chats don't push the agency's own chats off its list of 30", async () => {
    for (let i = 0; i < 40; i++) chat({ id: `team${i}`, access: "TEAM", updatedAt: new Date(Date.now() + 1000) });
    expect(await ids("cA")).toEqual(["chatA"]);
  });

  it("input cannot ask for team chats, and Sonic chats stay unlisted", async () => {
    chat({ id: "sonic", agentKey: "sonic" });
    const list = await listAgentChats({ clientAccountId: "cA", access: "TEAM", agentKey: "sonic" } as { clientAccountId: string });
    if (isError(list)) throw new Error(list.error);
    expect(list.map((c) => c.id)).toEqual(["chatA"]);
  });

  it("another agency's client id lists nothing", async () => {
    expect(await ids("cB")).toEqual([]);
    portalAuth.mockResolvedValue(staffB);
    expect(await ids("cA")).toEqual([]);
  });
});

describe("getAgentChat", () => {
  it("turns a 31-minute-old RUNNING reply into FAILED with the exact text", async () => {
    const old = new Date(Date.now() - 31 * 60 * 1000);
    db.agentChatMessage.push({ id: "u1", chatId: "chatA", role: "USER", content: "Hi", status: null, toolEvents: [], createdAt: new Date(old.getTime() - 1) });
    db.agentChatMessage.push({ id: "r1", chatId: "chatA", role: "ASSISTANT", content: "", status: "RUNNING", startedAt: old, toolEvents: [], createdAt: old });
    const view = await getAgentChat("chatA");
    if (isError(view)) throw new Error(view.error);
    expect(STALE_RUN_ERROR).toBe("The agent stopped before finishing. Please try again.");
    expect(db.agentChatMessage[1]).toMatchObject({ status: "FAILED", error: "The agent stopped before finishing. Please try again." });
    expect(view.running).toBe(false);
    expect(view.messages[1]).toMatchObject({ id: "r1", status: "FAILED", error: STALE_RUN_ERROR });
  });

  it("fails a reply still QUEUED after 2 hours with its own text, and tells an open screen", async () => {
    const at = (minutes: number) => new Date(Date.now() - minutes * 60 * 1000);
    db.agentChatMessage.push({ id: "q1", chatId: "chatA", role: "ASSISTANT", content: "", status: "QUEUED", toolEvents: [], createdAt: at(119) });
    expect(((await getAgentChat("chatA")) as ChatView).running).toBe(true);
    expect(broadcast).not.toHaveBeenCalled();
    db.agentChatMessage[0].createdAt = at(121);
    const view = (await getAgentChat("chatA")) as ChatView;
    const error = "The agent didn't get to this message in time. Please send it again.";
    expect(view.running).toBe(false);
    expect(view.messages[0]).toMatchObject({ status: "FAILED", error });
    expect(broadcast).toHaveBeenCalledTimes(1);
    expect(broadcast).toHaveBeenCalledWith(expect.stringContaining("chatA"), { type: "error", message: error });
  });

  it("leaves a 5-minute-old RUNNING reply running", async () => {
    const recent = new Date(Date.now() - 5 * 60 * 1000);
    db.agentChatMessage.push({ id: "r1", chatId: "chatA", role: "ASSISTANT", content: "", status: "RUNNING", startedAt: recent, toolEvents: [], createdAt: recent });
    const view = (await getAgentChat("chatA")) as ChatView;
    expect(view.running).toBe(true);
    expect(db.agentChatMessage[0].status).toBe("RUNNING");
  });

  it("shows the messages with their files, work and status lines, and no file bytes", async () => {
    const t = Date.now() - 60_000;
    db.agentChatMessage.push({ id: "u1", chatId: "chatA", role: "USER", content: "Plan please", status: null, toolEvents: [], createdAt: new Date(t) });
    db.agentChatMessage.push({ id: "r1", chatId: "chatA", role: "ASSISTANT", content: "Here it is", status: "DONE", toolEvents: ["Checking analytics…"], createdAt: new Date(t + 1) });
    db.agentFile.push({ id: "f1", chatId: "chatA", messageId: "r1", name: "plan.md", size: 12, mimeType: "text/markdown", data: Buffer.from("secret bytes"), createdAt: new Date(t + 2) });
    db.agentDeliverable.push({ id: "d1", clientAccountId: "cA", chatId: "chatA", agentKey: "seo", access: "AGENCY", kind: "PLAN", title: "Plan", body: "# Plan", files: ["plan.md", "gone.md"], driveFileId: "doc1", wordpressPostId: null, messageId: "r1", createdAt: new Date(t + 3) });
    db.agentProposal.push({ id: "p1", clientAccountId: "cA", chatId: "chatA", agentKey: "seo", access: "AGENCY", kind: "BRAIN_UPDATE", payload: { section: "voiceTone", mode: "append", text: "Friendly", reason: "From the site" }, status: "PENDING", messageId: "r1", createdAt: new Date(t + 4) });
    wpConfigs.push({ clientAccountId: "cA", wpSiteUrl: "https://acme.test", wpUsername: "admin" });

    const view = (await getAgentChat("chatA")) as ChatView;
    expect(view.chat).toMatchObject({ id: "chatA", agentKey: "assistant", clientAccountId: "cA" });
    expect(view.canWrite).toBe(true);
    expect(view.missingBrain.length).toBeGreaterThan(0);
    const [user, reply] = view.messages;
    expect(user).toMatchObject({ role: "USER", content: "Plan please", files: [], deliverables: [], proposals: [] });
    expect(reply.statusLines).toEqual(["Checking analytics…"]);
    expect(reply.files).toEqual([{ id: "f1", name: "plan.md", size: 12 }]);
    expect(reply.deliverables).toEqual([
      expect.objectContaining({ id: "d1", clientName: "Acme Plumbing", files: [{ id: "f1", name: "plan.md", size: 12 }], driveUrl: "https://docs.google.com/document/d/doc1/edit", canWordPress: true }),
    ]);
    expect(reply.proposals).toEqual([
      expect.objectContaining({ id: "p1", kind: "BRAIN_UPDATE", summary: "Add to Voice & tone in the Brain", clientName: "Acme Plumbing", status: "PENDING" }),
    ]);
    expect(JSON.stringify(view)).not.toContain("secret bytes");
    expect(JSON.stringify(view)).not.toContain("c2VjcmV0");
  });

  it("says who may send here (canWrite) and who may approve or save (canAct)", async () => {
    const flags = async (me: unknown, id: string) => {
      portalAuth.mockResolvedValue(me);
      const { access, canWrite, canAct } = (await getAgentChat(id)) as ChatView;
      return { access, canWrite, canAct };
    };
    expect(await flags(staffA, "chatA")).toEqual({ access: undefined, canWrite: true, canAct: true });
    for (const me of [adminInA, managerInA]) {
      expect(await flags(me, "chatA")).toEqual({ access: "AGENCY", canWrite: true, canAct: true });
      expect(await flags(me, "chatT")).toEqual({ access: "TEAM", canWrite: true, canAct: true });
    }
    expect(await flags(memberInA, "chatA")).toEqual({ access: "AGENCY", canWrite: false, canAct: false });
    expect(await flags(memberInA, "chatT")).toEqual({ access: "TEAM", canWrite: true, canAct: false });
  });

  it("an agency-level chat has no missingBrain", async () => {
    db.agentChat.push({ id: "chatAx", agencyId: "A", clientAccountId: null, agentKey: "ads", access: "AGENCY", title: "x", createdAt: new Date(), updatedAt: new Date() });
    expect(((await getAgentChat("chatAx")) as ChatView).missingBrain).toEqual([]);
  });

  it("team work that sits in an agency chat is still left out for an agency user", async () => {
    db.agentChatMessage.push({ id: "r1", chatId: "chatA", role: "ASSISTANT", content: "x", status: "DONE", toolEvents: [], createdAt: new Date() });
    db.agentDeliverable.push({ id: "dT", clientAccountId: "cA", chatId: "chatA", agentKey: "assistant", access: "TEAM", kind: "PLAN", title: "Team plan", body: "", files: [], messageId: "r1", createdAt: new Date() });
    db.agentProposal.push({ id: "pT", clientAccountId: "cA", chatId: "chatA", agentKey: "assistant", access: "TEAM", kind: "TASK", payload: { title: "Team task" }, status: "PENDING", messageId: "r1", createdAt: new Date() });
    const agency = (await getAgentChat("chatA")) as ChatView;
    expect([agency.messages[0].deliverables, agency.messages[0].proposals]).toEqual([[], []]);
    portalAuth.mockResolvedValue(memberInA);
    const team = (await getAgentChat("chatA")) as ChatView;
    expect([team.messages[0].deliverables.length, team.messages[0].proposals.length]).toEqual([1, 1]);
  });

  it("gives agency B's chat the same not-found error as a missing id", async () => {
    expect(await getAgentChat("chatB")).toEqual({ error: "Not found." });
    expect(await getAgentChat("nope")).toEqual({ error: "Not found." });
  });
});

describe("stopAgentRun", () => {
  it("marks a QUEUED reply STOPPED", async () => {
    db.agentChatMessage.push({ id: "r1", chatId: "chatA", role: "ASSISTANT", status: "QUEUED", createdAt: new Date() });
    expect(await stopAgentRun("chatA")).toEqual({ ok: true });
    expect(db.agentChatMessage[0]).toMatchObject({ status: "STOPPED", error: "Stopped." });
    expect(broadcast).toHaveBeenCalledWith("agent-chat:chatA", { type: "error", message: "Stopped." });
  });

  it("aborts a RUNNING reply in this process and leaves the status to the run", async () => {
    db.agentChatMessage.push({ id: "r1", chatId: "chatA", role: "ASSISTANT", status: "RUNNING", startedAt: new Date(), createdAt: new Date() });
    const controller = registerRun("r1");
    try {
      expect(await stopAgentRun("chatA")).toEqual({ ok: true });
      expect(controller.signal.aborted).toBe(true);
      expect(db.agentChatMessage[0].status).toBe("RUNNING");
    } finally {
      unregisterRun("r1");
    }
  });

  it("marks a RUNNING reply that isn't in this process STOPPED", async () => {
    db.agentChatMessage.push({ id: "r1", chatId: "chatA", role: "ASSISTANT", status: "RUNNING", startedAt: new Date(), createdAt: new Date() });
    expect(await stopAgentRun("chatA")).toEqual({ ok: true });
    expect(db.agentChatMessage[0]).toMatchObject({ status: "STOPPED", error: "Stopped." });
  });

  it("refuses a MEMBER and another agency's chat", async () => {
    db.agentChatMessage.push({ id: "rB", chatId: "chatB", role: "ASSISTANT", status: "QUEUED", createdAt: new Date() });
    expect(await stopAgentRun("chatB")).toEqual({ error: "Not found." });
    portalAuth.mockResolvedValue(memberInA);
    expect(await stopAgentRun("chatA")).toEqual({ error: TEAM_READ_ONLY });
    expect(db.agentChatMessage[0].status).toBe("QUEUED");
  });
});

describe("listClientDeliverables", () => {
  it("lists the client's deliverables newest first, without file bytes", async () => {
    db.agentDeliverable.push({ id: "d1", clientAccountId: "cA", chatId: "chatA", access: "AGENCY", kind: "PLAN", title: "Old", body: "", files: [], driveFileId: null, wordpressPostId: null, messageId: null, createdAt: new Date(Date.now() - 1000) });
    db.agentDeliverable.push({ id: "d2", clientAccountId: "cA", chatId: "chatA", access: "AGENCY", kind: "BLOG_POST", title: "New", body: "", files: [], driveFileId: null, wordpressPostId: "42", messageId: null, createdAt: new Date() });
    const list = (await listClientDeliverables("cA")) as DeliverableView[];
    expect(list.map((d) => d.id)).toEqual(["d2", "d1"]);
    expect(list[0]).toMatchObject({ kind: "BLOG_POST", wordpressPostId: "42", canWordPress: false, driveUrl: null, files: [] });
  });

  it("gives an agency user AGENCY work only, and the team both", async () => {
    const row = (id: string, access: string, minAgo: number) => ({ id, clientAccountId: "cA", chatId: "x", access, kind: "PLAN", title: id, body: "", files: [], driveFileId: null, wordpressPostId: null, messageId: null, createdAt: new Date(Date.now() - minAgo * 60_000) });
    db.agentDeliverable.push(row("own", "AGENCY", 90));
    for (let i = 0; i < 55; i++) db.agentDeliverable.push(row(`team${i}`, "TEAM", i));
    // Filtered in the query: newer team work doesn't push the agency's own off its list of 50.
    expect(((await listClientDeliverables("cA")) as DeliverableView[]).map((d) => d.id)).toEqual(["own"]);
    portalAuth.mockResolvedValue(memberInA);
    expect(((await listClientDeliverables("cA")) as DeliverableView[])[0].id).toBe("team0");
  });

  it("refuses another agency's client", async () => {
    db.agentDeliverable.push({ id: "dB", clientAccountId: "cB", chatId: "chatB", access: "AGENCY", kind: "PLAN", title: "B", body: "", files: [], driveFileId: null, wordpressPostId: null, messageId: null, createdAt: new Date() });
    expect(await listClientDeliverables("cB")).toEqual({ error: "Not found." });
  });
});

describe("getAgentUsage", () => {
  const row = { calls: 2, tokens: 900, cacheReads: 5, costUsd: 0.4 };
  const report = { totals: row, byAgent: [{ agentKey: "seo", label: "SEO", ...row }], byClient: [], bySource: [{ source: "internal-skill", ...row }] };

  it("gives the team the dollar figures and an agency user the same report without them", async () => {
    agentUsageSummary.mockResolvedValue({ runs: 7, cap: 200 });
    agencyUsageReport.mockResolvedValue(report);
    const agency = (await getAgentUsage()) as unknown as { runs: number; report: typeof report };
    expect(agency.runs).toBe(7);
    expect(JSON.stringify(agency)).not.toContain("costUsd");
    expect(JSON.stringify(agency)).not.toContain("bySource");
    expect(JSON.stringify(agency)).not.toContain("internal-skill");
    expect(agency.report.byAgent[0].tokens).toBe(900);
    portalAuth.mockResolvedValue(memberInA);
    const team = (await getAgentUsage()) as unknown as { report: typeof report };
    expect(team.report.totals.costUsd).toBe(0.4);
    expect(agentUsageSummary).toHaveBeenCalledWith("A");
    expect(agencyUsageReport).toHaveBeenCalledWith("A", "2026-12");
  });

  it("gives the team viewer the keyword data spend and cap", async () => {
    agentUsageSummary.mockResolvedValue({ runs: 7, cap: 200 });
    agencyUsageReport.mockResolvedValue(report);
    portalAuth.mockResolvedValue(memberInA);
    agencyDataSpend.mockResolvedValue({ usd: 3.4, capUsd: 20 });
    expect(await getAgentUsage()).toMatchObject({ dataSpend: { usd: 3.4, capUsd: 20 } });
    expect(agencyDataSpend).toHaveBeenCalledWith("A");
  });

  it("leaves dataSpend out for an agency user, without reading it", async () => {
    agentUsageSummary.mockResolvedValue({ runs: 7, cap: 200 });
    agencyUsageReport.mockResolvedValue(report);
    agencyDataSpend.mockClear();
    teamAgentUsage.mockClear();
    const r = await getAgentUsage();
    expect(r).not.toHaveProperty("dataSpend");
    expect(r).not.toHaveProperty("teamUse");
    expect(JSON.stringify(r)).not.toContain("capUsd");
    expect(agencyDataSpend).not.toHaveBeenCalled();
    expect(teamAgentUsage).not.toHaveBeenCalled();
  });

  it("gives a team viewer our team's own use on this agency", async () => {
    agentUsageSummary.mockResolvedValue({ runs: 7, cap: 200 });
    agencyUsageReport.mockResolvedValue(report);
    portalAuth.mockResolvedValue(memberInA);
    teamAgentUsage.mockResolvedValue({ images: 4, dataUsd: 1.2 });
    expect(await getAgentUsage()).toMatchObject({ teamUse: { images: 4, dataUsd: 1.2 } });
    expect(teamAgentUsage).toHaveBeenCalledWith("A");
  });
});
