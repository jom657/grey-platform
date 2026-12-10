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
jest.mock("@/lib/agency-agents/usage", () => ({
  agentRunCapBlock: (...a: unknown[]) => agentRunCapBlock(...a),
  agentUsageSummary: (...a: unknown[]) => agentUsageSummary(...a),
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
    const v = row[k];
    if (cond === null) return v === null || v === undefined;
    if (cond && typeof cond === "object" && !(cond instanceof Date)) {
      const c = cond as { in?: unknown[]; lt?: Date; not?: unknown };
      if (c.in) return c.in.includes(v);
      if (c.lt) return v !== null && v !== undefined && (val(v) as number) < c.lt.getTime();
      if ("not" in c) return v !== c.not;
      return true;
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
import { STALE_RUN_ERROR, chatTitleFrom } from "@/lib/agency-agents/chat-read";
import type { ChatView, DeliverableView } from "@/lib/agency-agents/chat-read";

const staffA = { viewer: "agency", userId: "uA", agencyId: "A", agencyRole: "STAFF", canWrite: true };
const memberInA = { viewer: "team", userId: "m1", agencyId: "A", teamRole: "MEMBER", canWrite: false };
const managerInA = { viewer: "team", userId: "g1", agencyId: "A", teamRole: "MANAGER", canWrite: true };
const ON = ["tool:agents", "agent:seo", "agent:content", "agent:ads"];

const savedEnv = { mode: process.env.OUTBOUND_MODE, agents: process.env.AGENTS };

function seed() {
  agencies.A = { kind: "CUSTOMER", features: ON };
  agencies.B = { kind: "CUSTOMER", features: ON };
  db.clientAccount.push({ id: "cA", agencyId: "A", businessName: "Acme Plumbing", brain: null });
  db.clientAccount.push({ id: "cB", agencyId: "B", businessName: "Bravo Roofing", brain: null });
  db.agentChat.push({ id: "chatA", agencyId: "A", clientAccountId: "cA", agentKey: "seo", title: "New chat", createdById: "uA", createdAt: new Date(), updatedAt: new Date() });
  db.agentChat.push({ id: "chatB", agencyId: "B", clientAccountId: "cB", agentKey: "seo", title: "New chat", createdById: "uB", createdAt: new Date(), updatedAt: new Date() });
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

  it("refuses an agent switched off for the agency", async () => {
    agencies.A.features = ["tool:agents"];
    expect(await sendAgentMessage({ chatId: "chatA", text: "Hi" })).toEqual({ error: "This agent is off for this agency." });
  });

  it("refuses when the monthly cap is reached", async () => {
    agentRunCapBlock.mockResolvedValue("Your agency has used this month's agent runs.");
    expect(await sendAgentMessage({ chatId: "chatA", text: "Hi" })).toEqual({ error: "Your agency has used this month's agent runs." });
    expect(agentRunCapBlock).toHaveBeenCalledWith("A");
    expect(db.agentChatMessage).toHaveLength(0);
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

  it("fails a reply stuck for over 30 minutes instead of refusing the send", async () => {
    const old = new Date(Date.now() - 31 * 60 * 1000);
    db.agentChatMessage.push({ id: "stuck", chatId: "chatA", role: "ASSISTANT", status: "QUEUED", createdAt: old });
    expect(isError(await sendAgentMessage({ chatId: "chatA", text: "Try again" }))).toBe(false);
    expect(db.agentChatMessage[0]).toMatchObject({ status: "FAILED", error: STALE_RUN_ERROR });
  });

  it("lets a team MANAGER send in the agency's portal", async () => {
    portalAuth.mockResolvedValue(managerInA);
    expect(isError(await sendAgentMessage({ chatId: "chatA", text: "Hi" }))).toBe(false);
  });
});

describe("createAgentChat and listAgentChats", () => {
  it("refuses Sonic (not runnable yet) and unknown agents", async () => {
    expect(await createAgentChat({ clientAccountId: "cA", agentKey: "sonic" })).toEqual({ error: "This agent isn't available yet." });
    expect(await createAgentChat({ clientAccountId: "cA", agentKey: "nope" })).toEqual({ error: "This agent isn't available yet." });
    expect(db.agentChat).toHaveLength(2);
  });

  it("refuses a chat for another agency's client", async () => {
    expect(await createAgentChat({ clientAccountId: "cB", agentKey: "seo" })).toEqual({ error: "Not found." });
    expect(db.agentChat).toHaveLength(2);
  });

  it("creates a client chat and an agency-level chat, titled New chat", async () => {
    const c = await createAgentChat({ clientAccountId: "cA", agentKey: "content" });
    const a = await createAgentChat({ clientAccountId: null, agentKey: "seo" });
    if (isError(c) || isError(a)) throw new Error("refused");
    expect(db.agentChat.find((r) => r.id === c.chatId)).toMatchObject({ agencyId: "A", clientAccountId: "cA", agentKey: "content", title: "New chat", createdById: "uA" });
    expect(db.agentChat.find((r) => r.id === a.chatId)).toMatchObject({ agencyId: "A", clientAccountId: null, agentKey: "seo" });
  });

  it("refuses a read-only MEMBER", async () => {
    portalAuth.mockResolvedValue(memberInA);
    expect(await createAgentChat({ clientAccountId: "cA", agentKey: "seo" })).toEqual({ error: TEAM_READ_ONLY });
  });

  it("refuses when AI agents are off for the agency", async () => {
    agencies.A.features = [];
    expect(await createAgentChat({ clientAccountId: "cA", agentKey: "seo" })).toEqual({ error: "AI agents are off for this agency." });
  });

  it("lists only this agency's chats for that client (or agency level) and agent, newest first", async () => {
    db.agentChat.push({ id: "chatA2", agencyId: "A", clientAccountId: "cA", agentKey: "seo", title: "Later", createdAt: new Date(), updatedAt: new Date(Date.now() + 1000) });
    db.agentChat.push({ id: "chatAx", agencyId: "A", clientAccountId: null, agentKey: "seo", title: "Agency", createdAt: new Date(), updatedAt: new Date() });
    db.agentChat.push({ id: "chatAc", agencyId: "A", clientAccountId: "cA", agentKey: "content", title: "Content", createdAt: new Date(), updatedAt: new Date() });
    const list = await listAgentChats({ clientAccountId: "cA", agentKey: "seo" });
    if (isError(list)) throw new Error(list.error);
    expect(list.map((c) => c.id)).toEqual(["chatA2", "chatA"]);
    const agencyLevel = await listAgentChats({ clientAccountId: null, agentKey: "seo" });
    if (isError(agencyLevel)) throw new Error(agencyLevel.error);
    expect(agencyLevel.map((c) => c.id)).toEqual(["chatAx"]);
    // Agency B's client id lists nothing of B's.
    expect(await listAgentChats({ clientAccountId: "cB", agentKey: "seo" })).toEqual([]);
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
    db.agentDeliverable.push({ id: "d1", clientAccountId: "cA", chatId: "chatA", agentKey: "seo", kind: "PLAN", title: "Plan", body: "# Plan", files: ["plan.md", "gone.md"], driveFileId: "doc1", wordpressPostId: null, messageId: "r1", createdAt: new Date(t + 3) });
    db.agentProposal.push({ id: "p1", clientAccountId: "cA", chatId: "chatA", agentKey: "seo", kind: "BRAIN_UPDATE", payload: { section: "voiceTone", mode: "append", text: "Friendly", reason: "From the site" }, status: "PENDING", messageId: "r1", createdAt: new Date(t + 4) });
    wpConfigs.push({ clientAccountId: "cA", wpSiteUrl: "https://acme.test", wpUsername: "admin" });

    const view = (await getAgentChat("chatA")) as ChatView;
    expect(view.chat).toMatchObject({ id: "chatA", agentKey: "seo", clientAccountId: "cA" });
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

  it("is read-only for a team MEMBER (canWrite false) and empty missingBrain for an agency-level chat", async () => {
    portalAuth.mockResolvedValue(memberInA);
    db.agentChat.push({ id: "chatAx", agencyId: "A", clientAccountId: null, agentKey: "ads", title: "x", createdAt: new Date(), updatedAt: new Date() });
    const view = (await getAgentChat("chatAx")) as ChatView;
    expect(view.canWrite).toBe(false);
    expect(view.missingBrain).toEqual([]);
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
    db.agentDeliverable.push({ id: "d1", clientAccountId: "cA", chatId: "chatA", kind: "PLAN", title: "Old", body: "", files: [], driveFileId: null, wordpressPostId: null, messageId: null, createdAt: new Date(Date.now() - 1000) });
    db.agentDeliverable.push({ id: "d2", clientAccountId: "cA", chatId: "chatA", kind: "BLOG_POST", title: "New", body: "", files: [], driveFileId: null, wordpressPostId: "42", messageId: null, createdAt: new Date() });
    const list = (await listClientDeliverables("cA")) as DeliverableView[];
    expect(list.map((d) => d.id)).toEqual(["d2", "d1"]);
    expect(list[0]).toMatchObject({ kind: "BLOG_POST", wordpressPostId: "42", canWordPress: false, driveUrl: null, files: [] });
  });

  it("refuses another agency's client", async () => {
    db.agentDeliverable.push({ id: "dB", clientAccountId: "cB", chatId: "chatB", kind: "PLAN", title: "B", body: "", files: [], driveFileId: null, wordpressPostId: null, messageId: null, createdAt: new Date() });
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
    const r = await getAgentUsage();
    expect(r).not.toHaveProperty("dataSpend");
    expect(JSON.stringify(r)).not.toContain("capUsd");
    expect(agencyDataSpend).not.toHaveBeenCalled();
  });
});
