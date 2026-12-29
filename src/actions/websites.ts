"use server";

// Websites: our team builds client websites in a chat with the website agent. Every action asks
// websiteUser() first and answers "Not found." to anyone else, before it reads its input or the database.
// Our team works for every agency, so nothing here is scoped to one. The run itself happens on the
// website queue (src/lib/websites/queue.ts).
import { RUN_STOPPED } from "@/lib/agency-agents/chat-events";
import { abortRun } from "@/lib/agency-agents/run-registry";
import { ACTIVE_RUN_STATUSES, chatTitleFrom, NEW_CHAT_TITLE } from "@/lib/agency-agents/run-shared";
import { broadcastRunEvent } from "@/lib/agents/skills/run-broadcaster";
import { agentWorkerExpected } from "@/lib/platform/outbound";
import prisma from "@/lib/prisma";
import { NOT_FOUND, websiteUser } from "@/lib/websites/access";
import { clientSlug } from "@/lib/websites/client-file";
import { enqueueWebsiteRun } from "@/lib/websites/queue";
import {
  failStaleReplies,
  findClients,
  loadBuilds,
  loadBuildView,
  websiteChannel,
  type BuildSummary,
  type BuildView,
  type WebsiteClient,
} from "@/lib/websites/read";

type Result<T> = T | { error: string };

const AGENTS_NOT_RUNNING = "Agents are not running right now.";
const ALREADY_RUNNING = "This build is already running.";
const BAD_TEXT = "Write a message of up to 8,000 characters.";
const MAX_TEXT = 8_000;
const MAX_QUERY = 100;

const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 64;
/** A filter that may be left out. */
const isIdOrNone = (v: unknown): v is string | undefined => v === undefined || isId(v);

/** The latest 50 builds, of every agency or only this one's or this client's. */
export async function listWebsiteBuilds(input: { clientAccountId?: string; agencyId?: string }): Promise<Result<BuildSummary[]>> {
  if (!(await websiteUser())) return { error: NOT_FOUND };
  const { clientAccountId, agencyId } = input ?? {};
  if (!isIdOrNone(clientAccountId) || !isIdOrNone(agencyId)) return { error: NOT_FOUND };
  return loadBuilds({ clientAccountId, agencyId });
}

/** ACTIVE clients a build can be started for, by part of their name. With `clientAccountId`: that one, or none. */
export async function searchWebsiteClients(input: {
  query?: string;
  agencyId?: string;
  clientAccountId?: string;
}): Promise<Result<WebsiteClient[]>> {
  if (!(await websiteUser())) return { error: NOT_FOUND };
  const { query, agencyId, clientAccountId } = input ?? {};
  if (!isIdOrNone(clientAccountId) || !isIdOrNone(agencyId)) return { error: NOT_FOUND };
  const text = typeof query === "string" ? query.trim().slice(0, MAX_QUERY) : "";
  return findClients({ query: text, agencyId, clientAccountId });
}

/** Starts an empty build for an ACTIVE client; the first message names it. */
export async function createWebsiteBuild(input: { clientAccountId: string }): Promise<Result<{ buildId: string }>> {
  const me = await websiteUser();
  if (!me) return { error: NOT_FOUND };
  const id = input?.clientAccountId;
  if (!isId(id)) return { error: NOT_FOUND };
  const client = await prisma.clientAccount.findFirst({
    where: { id, status: "ACTIVE" },
    select: { id: true, businessName: true, agencyId: true },
  });
  if (!client) return { error: NOT_FOUND };
  const build = await prisma.websiteBuild.create({
    data: {
      agencyId: client.agencyId,
      clientAccountId: client.id,
      slug: await clientSlug(client),
      title: NEW_CHAT_TITLE,
      createdById: me.userId,
    },
    select: { id: true },
  });
  return { buildId: build.id };
}

/** One build with its messages and files. */
export async function getWebsiteBuild(buildId: string): Promise<Result<BuildView>> {
  if (!(await websiteUser())) return { error: NOT_FOUND };
  if (!isId(buildId)) return { error: NOT_FOUND };
  return (await loadBuildView(buildId)) ?? { error: NOT_FOUND };
}

/** Sends a message and queues the website agent's reply. */
export async function sendWebsiteMessage(input: { buildId: string; text: string }): Promise<Result<{ messageId: string }>> {
  const me = await websiteUser();
  if (!me) return { error: NOT_FOUND };
  const text = typeof input?.text === "string" ? input.text.trim() : "";
  if (text.length < 1 || text.length > MAX_TEXT) return { error: BAD_TEXT };
  if (!isId(input.buildId)) return { error: NOT_FOUND };
  const build = await prisma.websiteBuild.findUnique({ where: { id: input.buildId }, select: { id: true } });
  if (!build) return { error: NOT_FOUND };
  if (!agentWorkerExpected()) return { error: AGENTS_NOT_RUNNING };

  // A reply whose run died, or that waited too long, mustn't keep the build busy.
  await failStaleReplies([build.id]);
  const queued = await prisma.$transaction(async (tx) => {
    // Touching the build first locks its row until commit, so two sends to one build take turns and
    // the second sees the first one's QUEUED reply.
    await tx.websiteBuild.update({ where: { id: build.id }, data: { updatedAt: new Date() }, select: { id: true } });
    const active = await tx.websiteMessage.count({ where: { buildId: build.id, status: { in: [...ACTIVE_RUN_STATUSES] } } });
    if (active > 0) return null;
    const earlier = await tx.websiteMessage.count({ where: { buildId: build.id } });
    // The run needs the USER message strictly before the reply: explicit times 1 ms apart.
    const sentAt = new Date();
    await tx.websiteMessage.create({
      data: { buildId: build.id, role: "USER", content: text, createdById: me.userId, createdAt: sentAt },
      select: { id: true },
    });
    const reply = await tx.websiteMessage.create({
      data: { buildId: build.id, role: "ASSISTANT", status: "QUEUED", createdAt: new Date(sentAt.getTime() + 1) },
      select: { id: true },
    });
    if (earlier === 0) {
      await tx.websiteBuild.update({ where: { id: build.id }, data: { title: chatTitleFrom(text) }, select: { id: true } });
    }
    return reply.id;
  });
  if (!queued) return { error: ALREADY_RUNNING };

  try {
    await enqueueWebsiteRun(queued);
  } catch (e) {
    // The reply stays QUEUED and is failed as stale after 2 hours; the queue logs its own errors.
    console.error("[websites] enqueue failed:", e);
  }
  return { messageId: queued };
}

/** Stops the build's queued or running reply. */
export async function stopWebsiteRun(buildId: string): Promise<Result<{ ok: true }>> {
  if (!(await websiteUser())) return { error: NOT_FOUND };
  if (!isId(buildId)) return { error: NOT_FOUND };
  const build = await prisma.websiteBuild.findUnique({ where: { id: buildId }, select: { id: true } });
  if (!build) return { error: NOT_FOUND };

  const active = await prisma.websiteMessage.findFirst({
    where: { buildId, role: "ASSISTANT", status: { in: [...ACTIVE_RUN_STATUSES] } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, status: true },
  });
  if (!active) return { ok: true };

  const markStopped = async (from: "QUEUED" | "RUNNING") => {
    const res = await prisma.websiteMessage.updateMany({
      where: { id: active.id, status: from },
      data: { status: "STOPPED", error: RUN_STOPPED, finishedAt: new Date() },
    });
    if (res.count > 0) broadcastRunEvent(websiteChannel(buildId), { type: "error", message: RUN_STOPPED });
    return res.count > 0;
  };
  // When it started in between, the run is stopped instead.
  if (active.status === "QUEUED" && (await markStopped("QUEUED"))) return { ok: true };
  // The run in this process writes STOPPED itself. One that isn't here (a restart, another process) is
  // marked now, so the build doesn't hang.
  if (!abortRun(active.id)) await markStopped("RUNNING");
  return { ok: true };
}
