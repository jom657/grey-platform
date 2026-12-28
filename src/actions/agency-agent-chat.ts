"use server";

// Agency agent chat: staff, and the team working in an agency's portal, chat with the AI agent per
// client or at the agency level. The agency always comes from portalAuth(); chats, messages and work
// are reached only through tenantDb(agencyId) and the viewer's filter (visibility.ts), so another
// agency's chat, our team's own chat (for an agency user) and a missing one all give "Not found.",
// before any other message or side effect. A chat's level is set when it is created and decides from
// then on who may write in it (canWriteInChat: a team MEMBER only in team chats), and whether the
// agency's switch and monthly cap apply (agency chats only). The run itself happens on the agent
// queue (src/lib/agency-agents/queue.ts).
import type { AgentAccess } from "@prisma/client";
import prisma from "@/lib/prisma";
import { portalAuth } from "@/lib/auth";
import { requireTeamChatWrite, TEAM_READ_ONLY } from "@/lib/portal/write-guard";
import { tenantDb } from "@/lib/tenant/db";
import { agentWorkerExpected } from "@/lib/platform/outbound";
import { broadcastRunEvent } from "@/lib/agents/skills/run-broadcaster";
import { chatChannel, RUN_STOPPED } from "@/lib/agency-agents/chat-events";
import {
  ACTIVE_RUN_STATUSES,
  NEW_CHAT_TITLE,
  chatTitleFrom,
  failStaleRuns,
  loadAgentAction,
  loadChatView,
  loadClientActions,
  loadClientDeliverables,
  toChatSummary,
  type ActionView,
  type ChatSummary,
  type ChatView,
  type DeliverableView,
} from "@/lib/agency-agents/chat-read";
import { ASSISTANT_KEY } from "@/lib/agency-agents/brain-profile";
import { agentAccessBlock } from "@/lib/agency-agents/features";
import { enqueueAgentRun } from "@/lib/agency-agents/queue";
import { abortRun } from "@/lib/agency-agents/run-registry";
import { agencyDataSpend } from "@/lib/agency-agents/data-spend";
import { agentRunCapBlock, agentUsageSummary, teamAgentUsage, usageMonth } from "@/lib/agency-agents/usage";
import { accessFor, canWriteInChat, visibleWork } from "@/lib/agency-agents/visibility";
import { agencyUsageReport, withoutCost, type AgencyUsageReport, type AgencyUsageView } from "@/lib/ai-usage/report";

type Result<T> = T | { error: string };

const SIGN_IN = "Please sign in again.";
const NOT_FOUND = "Not found.";
const AGENTS_NOT_RUNNING = "Agents are not running right now.";
const ALREADY_RUNNING = "This chat is already running.";
const BAD_TEXT = "Write a message of up to 8,000 characters.";
const MAX_TEXT = 8_000;
const CHATS_LISTED = 30;

/** The agency's agent switch for a chat of this level (Agency is platform-only, so raw prisma). */
async function agentBlock(agencyId: string, access: AgentAccess): Promise<string | null> {
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { kind: true, features: true } });
  if (!agency) return NOT_FOUND;
  return agentAccessBlock(agency, access);
}

function clientIdOrNull(v: unknown): string | null | undefined {
  if (v === null) return null;
  return typeof v === "string" && v ? v : undefined;
}

/**
 * The latest 30 chats this viewer may see, for one client or (null) at the agency level. Chats with the
 * old SEO, Content and Ads agents are in the same list; Sonic was never available, so it isn't listed.
 */
export async function listAgentChats(input: { clientAccountId: string | null }): Promise<Result<ChatSummary[]>> {
  const me = await portalAuth();
  if (!me) return { error: SIGN_IN };
  const clientAccountId = clientIdOrNull(input?.clientAccountId);
  if (clientAccountId === undefined) return { error: NOT_FOUND };
  const rows = await tenantDb(me.agencyId).agentChat.findMany({
    where: { clientAccountId, agentKey: { not: "sonic" }, ...visibleWork(me) },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: CHATS_LISTED,
    select: { id: true, title: true, agentKey: true, access: true, clientAccountId: true, updatedAt: true },
  });
  return rows.map((c) => toChatSummary(c, me));
}

/** Starts an empty chat; the first send names it. Its level comes from the viewer, never from the input. */
export async function createAgentChat(input: { clientAccountId: string | null }): Promise<Result<{ chatId: string }>> {
  const gate = await requireTeamChatWrite();
  if (!gate.ok) return { error: gate.error };
  const { agencyId, userId } = gate.me;
  const access = accessFor(gate.me);
  if (!canWriteInChat(gate.me, access)) return { error: TEAM_READ_ONLY };
  const clientAccountId = clientIdOrNull(input?.clientAccountId);
  if (clientAccountId === undefined) return { error: NOT_FOUND };
  const blocked = await agentBlock(agencyId, access);
  if (blocked) return { error: blocked };

  const db = tenantDb(agencyId);
  if (clientAccountId) {
    const client = await db.clientAccount.findFirst({ where: { id: clientAccountId }, select: { id: true } });
    if (!client) return { error: NOT_FOUND };
  }
  const chat = await db.agentChat.create({
    data: { agencyId, clientAccountId, agentKey: ASSISTANT_KEY, access, title: NEW_CHAT_TITLE, createdById: userId },
    select: { id: true },
  });
  return { chatId: chat.id };
}

/** One chat with its messages and the work each reply made. A stuck reply is failed first (failStaleRuns). */
export async function getAgentChat(chatId: string): Promise<Result<ChatView>> {
  const me = await portalAuth();
  if (!me) return { error: SIGN_IN };
  if (typeof chatId !== "string" || !chatId) return { error: NOT_FOUND };
  const db = tenantDb(me.agencyId);
  // A chat this viewer may not see is left alone, stuck run included.
  const chat = await db.agentChat.findFirst({ where: { id: chatId, ...visibleWork(me) }, select: { id: true } });
  if (!chat) return { error: NOT_FOUND };
  await failStaleRuns(db, chat.id);
  const view = await loadChatView(db, chat.id, me);
  return view ?? { error: NOT_FOUND };
}

/** Sends a message and queues the agent's reply. */
export async function sendAgentMessage(input: { chatId: string; text: string }): Promise<Result<{ messageId: string }>> {
  const gate = await requireTeamChatWrite();
  if (!gate.ok) return { error: gate.error };
  const { agencyId, userId } = gate.me;
  const text = typeof input?.text === "string" ? input.text.trim() : "";
  if (text.length < 1 || text.length > MAX_TEXT) return { error: BAD_TEXT };
  if (typeof input.chatId !== "string" || !input.chatId) return { error: NOT_FOUND };

  const db = tenantDb(agencyId);
  const chat = await db.agentChat.findFirst({ where: { id: input.chatId, ...visibleWork(gate.me) }, select: { id: true, access: true } });
  if (!chat) return { error: NOT_FOUND };
  // From here on the chat's own level decides, not the viewer's.
  if (!canWriteInChat(gate.me, chat.access)) return { error: TEAM_READ_ONLY };
  if (!agentWorkerExpected()) return { error: AGENTS_NOT_RUNNING };
  // The monthly cap is the agency's; our team's chats don't count against it.
  const blocked = (await agentBlock(agencyId, chat.access)) ?? (chat.access === "AGENCY" ? await agentRunCapBlock(agencyId) : null);
  if (blocked) return { error: blocked };

  // A reply whose run died, or that waited too long, mustn't keep the chat busy.
  await failStaleRuns(db, chat.id);
  const queued = await db.$transaction(async (tx) => {
    // Touching the chat first locks its row until commit, so two sends to one chat take turns and
    // the second sees the first one's QUEUED reply.
    await tx.agentChat.update({ where: { id: chat.id }, data: { updatedAt: new Date() }, select: { id: true } });
    const active = await tx.agentChatMessage.count({ where: { chatId: chat.id, status: { in: [...ACTIVE_RUN_STATUSES] } } });
    if (active > 0) return null;
    const earlier = await tx.agentChatMessage.count({ where: { chatId: chat.id } });
    // The run reads its history up to the reply's createdAt and needs the USER message strictly
    // before it: explicit times 1 ms apart, never left to two default now() values.
    const sentAt = new Date();
    await tx.agentChatMessage.create({
      data: { chatId: chat.id, role: "USER", content: text, createdById: userId, createdAt: sentAt },
      select: { id: true },
    });
    const reply = await tx.agentChatMessage.create({
      data: { chatId: chat.id, role: "ASSISTANT", status: "QUEUED", createdAt: new Date(sentAt.getTime() + 1) },
      select: { id: true },
    });
    if (earlier === 0) {
      await tx.agentChat.update({ where: { id: chat.id }, data: { title: chatTitleFrom(text) }, select: { id: true } });
    }
    return reply.id;
  });
  if (!queued) return { error: ALREADY_RUNNING };

  try {
    await enqueueAgentRun(queued);
  } catch (e) {
    // The reply stays QUEUED and is failed as stale after 2 hours; the queue logs its own errors.
    console.error("[agent-chat] enqueue failed:", e);
  }
  return { messageId: queued };
}

/** Stops the chat's queued or running reply. */
export async function stopAgentRun(chatId: string): Promise<Result<{ ok: true }>> {
  const gate = await requireTeamChatWrite();
  if (!gate.ok) return { error: gate.error };
  if (typeof chatId !== "string" || !chatId) return { error: NOT_FOUND };
  const db = tenantDb(gate.me.agencyId);
  const chat = await db.agentChat.findFirst({ where: { id: chatId, ...visibleWork(gate.me) }, select: { id: true, access: true } });
  if (!chat) return { error: NOT_FOUND };
  if (!canWriteInChat(gate.me, chat.access)) return { error: TEAM_READ_ONLY };

  const active = await db.agentChatMessage.findFirst({
    where: { chatId, role: "ASSISTANT", status: { in: [...ACTIVE_RUN_STATUSES] } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, status: true },
  });
  if (!active) return { ok: true };

  const stopped = { status: "STOPPED" as const, error: RUN_STOPPED, finishedAt: new Date() };
  if (active.status === "QUEUED") {
    const res = await db.agentChatMessage.updateMany({ where: { id: active.id, status: "QUEUED" }, data: stopped });
    if (res.count > 0) {
      broadcastRunEvent(chatChannel(chatId), { type: "error", message: RUN_STOPPED });
      return { ok: true };
    }
    // It started in between: stop the run instead.
  }
  // The run in this process writes STOPPED itself. One that isn't here (a restart, another
  // process) is marked STOPPED now, only while still RUNNING, so the chat doesn't hang.
  if (!abortRun(active.id)) {
    const res = await db.agentChatMessage.updateMany({ where: { id: active.id, status: "RUNNING" }, data: stopped });
    if (res.count > 0) broadcastRunEvent(chatChannel(chatId), { type: "error", message: RUN_STOPPED });
  }
  return { ok: true };
}

/** The client's latest 50 deliverables this viewer may see, newest first. */
export async function listClientDeliverables(clientAccountId: string): Promise<Result<DeliverableView[]>> {
  const me = await portalAuth();
  if (!me) return { error: SIGN_IN };
  if (typeof clientAccountId !== "string" || !clientAccountId) return { error: NOT_FOUND };
  const db = tenantDb(me.agencyId);
  const client = await db.clientAccount.findFirst({ where: { id: clientAccountId }, select: { id: true } });
  if (!client) return { error: NOT_FOUND };
  return loadClientDeliverables(db, clientAccountId, me);
}

/**
 * The client's agent actions for its page: open ones first, then the latest 30 decided. For every
 * portal viewer (approving is a write, checked in agency-agent-work.ts); an agency user gets its own
 * agency's actions, the team also its own, with the raw error detail.
 */
export async function listClientActions(clientAccountId: string): Promise<Result<ActionView[]>> {
  const me = await portalAuth();
  if (!me) return { error: SIGN_IN };
  if (typeof clientAccountId !== "string" || !clientAccountId) return { error: NOT_FOUND };
  const db = tenantDb(me.agencyId);
  const client = await db.clientAccount.findFirst({ where: { id: clientAccountId }, select: { id: true } });
  if (!client) return { error: NOT_FOUND };
  return loadClientActions(db, clientAccountId, me);
}

/** One agent action, re-read by its card (while it runs, and after staff act on it). */
export async function getAgentAction(id: string): Promise<Result<ActionView>> {
  const me = await portalAuth();
  if (!me) return { error: SIGN_IN };
  if (typeof id !== "string" || !id || id.length > 64) return { error: NOT_FOUND };
  const view = await loadAgentAction(tenantDb(me.agencyId), id, me);
  return view ?? { error: NOT_FOUND };
}

/**
 * This month's agent runs, the agency's cap (null: no cap) and the token report. For every portal
 * viewer; an agency user's report has its dollar figures and per-source rows removed here, on the server.
 */
export async function getAgentUsage(): Promise<
  Result<{
    runs: number;
    cap: number | null;
    /** Images made this month and the cap (null: no cap). */
    images: number;
    imageCap: number | null;
    report: AgencyUsageReport | AgencyUsageView;
    /** Team viewers only: keyword data dollars this month and the cap (null: no cap). */
    dataSpend?: { usd: number; capUsd: number | null };
    /** Team viewers only: what our team's own chats used on this agency this month. */
    teamUse?: { images: number; dataUsd: number };
  }>
> {
  const me = await portalAuth();
  if (!me) return { error: SIGN_IN };
  const team = me.viewer === "team";
  const [summary, report, dataSpend, teamUse] = await Promise.all([
    agentUsageSummary(me.agencyId),
    agencyUsageReport(me.agencyId, usageMonth()),
    team ? agencyDataSpend(me.agencyId) : undefined,
    team ? teamAgentUsage(me.agencyId) : undefined,
  ]);
  return { ...summary, report: team ? report : withoutCost(report), ...(dataSpend ? { dataSpend } : {}), ...(teamUse ? { teamUse } : {}) };
}
