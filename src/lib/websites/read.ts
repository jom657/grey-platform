// What the Websites pages read. Only for our team: every caller has checked websiteUser() first. The bytes
// of a file (WebsiteFile.data) are never selected here.
import type { ChatMessageView, FileView } from "@/lib/agency-agents/chat-read";
import {
  ACTIVE_RUN_STATUSES,
  NEW_CHAT_TITLE,
  STALE_QUEUED_ERROR,
  STALE_QUEUED_MS,
  STALE_RUN_ERROR,
  STALE_RUN_MS,
} from "@/lib/agency-agents/run-shared";
import { broadcastRunEvent } from "@/lib/agents/skills/run-broadcaster";
import { toUsageView } from "@/lib/ai-usage/usage";
import prisma from "@/lib/prisma";

export type BuildSummary = {
  id: string;
  title: string;
  clientName: string;
  agencyName: string;
  stage: string | null;
  running: boolean;
  updatedAt: string;
};
export type WebsiteFileView = FileView & { createdAt: string };
export type WebsiteMessageView = Pick<ChatMessageView, "id" | "role" | "content" | "status" | "statusLines" | "error" | "usage"> & {
  files: WebsiteFileView[];
  /** Who wrote it; null for the agent's replies. */
  by: string | null;
};
export type BuildView = BuildSummary & {
  clientAccountId: string;
  stagingUrl: string | null;
  messages: WebsiteMessageView[];
  /** Every file of the build, newest first. */
  files: WebsiteFileView[];
};
export type WebsiteClient = { id: string; name: string; agencyName: string };

const BUILDS_LISTED = 50;
const MESSAGES_SHOWN = 200;
const CLIENTS_FOUND = 20;

/** The broadcaster channel one build's events go out on. */
export const websiteChannel = (buildId: string) => `website:${buildId}`;

/**
 * Fails these builds' replies that are RUNNING for over 30 minutes (the run died) or still QUEUED after 2
 * hours, so no build stays busy forever, and tells the open chats. As failStaleRuns does for the AI agent.
 */
export async function failStaleReplies(buildIds: string[], now: Date = new Date()): Promise<void> {
  if (buildIds.length === 0) return;
  const runCutoff = new Date(now.getTime() - STALE_RUN_MS);
  const queuedCutoff = new Date(now.getTime() - STALE_QUEUED_MS);
  const ran = await prisma.websiteMessage.updateManyAndReturn({
    where: {
      buildId: { in: buildIds },
      status: "RUNNING",
      OR: [{ startedAt: { lt: runCutoff } }, { startedAt: null, createdAt: { lt: runCutoff } }],
    },
    data: { status: "FAILED", error: STALE_RUN_ERROR, finishedAt: now },
    select: { buildId: true },
  });
  const waited = await prisma.websiteMessage.updateManyAndReturn({
    where: { buildId: { in: buildIds }, status: "QUEUED", createdAt: { lt: queuedCutoff } },
    data: { status: "FAILED", error: STALE_QUEUED_ERROR, finishedAt: now },
    select: { buildId: true },
  });
  for (const r of ran) broadcastRunEvent(websiteChannel(r.buildId), { type: "error", message: STALE_RUN_ERROR });
  for (const r of waited) broadcastRunEvent(websiteChannel(r.buildId), { type: "error", message: STALE_QUEUED_ERROR });
}

const SUMMARY_SELECT = {
  id: true,
  title: true,
  stage: true,
  updatedAt: true,
  clientAccount: { select: { businessName: true } },
  agency: { select: { name: true } },
} as const;

type SummaryRow = {
  id: string;
  title: string;
  stage: string | null;
  updatedAt: Date;
  clientAccount: { businessName: string };
  agency: { name: string };
};

/** A build keeps the stored "New chat" title until its first message; every screen calls that a new build. */
const shownTitle = (title: string) => (title === NEW_CHAT_TITLE ? "New build" : title);

function toSummary(b: SummaryRow, running: boolean): BuildSummary {
  return {
    id: b.id,
    title: shownTitle(b.title),
    clientName: b.clientAccount.businessName,
    agencyName: b.agency.name,
    stage: b.stage,
    running,
    updatedAt: b.updatedAt.toISOString(),
  };
}

/** The latest 50 builds, of every agency or only this one's or this client's. */
export async function loadBuilds(filter: { clientAccountId?: string; agencyId?: string }): Promise<BuildSummary[]> {
  const builds = await prisma.websiteBuild.findMany({
    where: { clientAccountId: filter.clientAccountId, agencyId: filter.agencyId },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: BUILDS_LISTED,
    select: SUMMARY_SELECT,
  });
  const ids = builds.map((b) => b.id);
  await failStaleReplies(ids);
  const active = await prisma.websiteMessage.findMany({
    where: { buildId: { in: ids }, status: { in: [...ACTIVE_RUN_STATUSES] } },
    select: { buildId: true },
  });
  const running = new Set(active.map((m) => m.buildId));
  return builds.map((b) => toSummary(b, running.has(b.id)));
}

/** One build with its latest 200 messages and all its files, or null. Fails a stuck reply first. */
export async function loadBuildView(buildId: string): Promise<BuildView | null> {
  await failStaleReplies([buildId]);
  const build = await prisma.websiteBuild.findUnique({
    where: { id: buildId },
    select: { ...SUMMARY_SELECT, clientAccountId: true, stagingUrl: true },
  });
  if (!build) return null;
  const [rows, files] = await Promise.all([
    prisma.websiteMessage.findMany({
      where: { buildId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: MESSAGES_SHOWN,
      select: {
        id: true,
        role: true,
        content: true,
        status: true,
        error: true,
        toolEvents: true,
        createdById: true,
        startedAt: true,
        finishedAt: true,
        inputTokens: true,
        outputTokens: true,
        cacheReadTokens: true,
        cacheWriteTokens: true,
        costUsd: true,
        numTurns: true,
      },
    }),
    prisma.websiteFile.findMany({
      where: { buildId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { id: true, name: true, size: true, messageId: true, createdAt: true },
    }),
  ]);
  rows.reverse();

  const writerIds = [...new Set(rows.flatMap((m) => (m.role === "USER" && m.createdById ? [m.createdById] : [])))];
  const writers = await prisma.user.findMany({
    where: { id: { in: writerIds } },
    select: { id: true, name: true, email: true },
  });
  const nameOf = new Map(writers.map((u) => [u.id, u.name || u.email]));
  const fileView = ({ id, name, size, createdAt }: FileView & { createdAt: Date }): WebsiteFileView => ({
    id,
    name,
    size,
    createdAt: createdAt.toISOString(),
  });

  return {
    ...toSummary(
      build,
      rows.some((m) => m.status === "QUEUED" || m.status === "RUNNING"),
    ),
    clientAccountId: build.clientAccountId,
    stagingUrl: build.stagingUrl,
    messages: rows.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      status: m.status,
      statusLines: Array.isArray(m.toolEvents) ? m.toolEvents.filter((x): x is string => typeof x === "string") : [],
      error: m.error,
      files: files.filter((f) => f.messageId === m.id).map(fileView),
      usage: m.role === "ASSISTANT" ? toUsageView(m, true) : null,
      by: m.role === "USER" && m.createdById ? (nameOf.get(m.createdById) ?? null) : null,
    })),
    files: files.map(fileView),
  };
}

/** Up to 20 ACTIVE clients a build can be started for, by name. */
export async function findClients(filter: { query: string; agencyId?: string; clientAccountId?: string }): Promise<WebsiteClient[]> {
  const clients = await prisma.clientAccount.findMany({
    where: {
      status: "ACTIVE",
      id: filter.clientAccountId,
      agencyId: filter.agencyId,
      ...(filter.query ? { businessName: { contains: filter.query, mode: "insensitive" as const } } : {}),
    },
    orderBy: [{ businessName: "asc" }, { id: "asc" }],
    take: CLIENTS_FOUND,
    select: { id: true, businessName: true, agency: { select: { name: true } } },
  });
  return clients.map((c) => ({ id: c.id, name: c.businessName, agencyName: c.agency.name }));
}
