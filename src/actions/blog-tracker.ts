"use server";

import prisma from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { countWords } from "@/lib/blog/validate";
import { buildTrackerRows, clientTrackerRows, type TrackerRow, type ClientTrackerRow } from "@/lib/blog/tracker";

async function loadTrackerRows(clientAccountId?: string): Promise<TrackerRow[]> {
  const where = clientAccountId ? { clientAccountId } : {};
  const [topics, posts] = await Promise.all([
    prisma.blogTopic.findMany({
      where,
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      take: 1000,
      select: {
        id: true,
        clientAccountId: true,
        topic: true,
        keyword: true,
        angle: true,
        serpScore: true,
        currentRank: true,
        notes: true,
        status: true,
        source: true,
        position: true,
        createdAt: true,
        clientAccount: { select: { businessName: true } },
      },
    }),
    prisma.blogPost.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 1000,
      select: {
        id: true,
        clientAccountId: true,
        topicId: true,
        title: true,
        keyword: true,
        status: true,
        wpUrl: true,
        publishedAt: true,
        createdAt: true,
        html: true,
        clientAccount: { select: { businessName: true } },
      },
    }),
  ]);
  return buildTrackerRows(
    topics.map(({ clientAccount, ...t }) => ({ ...t, clientName: clientAccount.businessName })),
    posts.map(({ clientAccount, html, ...p }) => ({ ...p, clientName: clientAccount.businessName, wordCount: countWords(html) }))
  );
}

/** Tools → Content → Tracker (team). */
export async function getBlogTracker(clientAccountId?: string): Promise<TrackerRow[]> {
  await requireAdminOrManager();
  return loadTrackerRows(clientAccountId);
}

export type ProjectBlogData =
  | { view: "none" }
  | { view: "client"; clientName: string; rows: ClientTrackerRow[] }
  | { view: "team"; canManage: boolean; clientAccountId: string; clientName: string; rows: TrackerRow[] };

/**
 * Project page → Blog tab. Team roles see the full tracker (ADMIN/MANAGER can
 * also act on it). CLIENT users only for their own linked, active project, and
 * only the client-safe columns.
 */
export async function getProjectBlog(projectId: string): Promise<ProjectBlogData> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  const [user, project] = await Promise.all([
    prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } }),
    prisma.project.findUnique({
      where: { id: projectId },
      select: {
        clientAccountId: true,
        clientAccount: { select: { businessName: true, status: true } },
        clientUsers: { where: { id: session.user.id }, select: { id: true } },
      },
    }),
  ]);
  if (!user || !project) throw new Error("Not found");
  if (!project.clientAccountId || !project.clientAccount) return { view: "none" };

  if (user.role === "CLIENT") {
    if (project.clientUsers.length === 0 || project.clientAccount.status === "ARCHIVED") throw new Error("Forbidden");
    const rows = await loadTrackerRows(project.clientAccountId);
    return { view: "client", clientName: project.clientAccount.businessName, rows: clientTrackerRows(rows) };
  }

  return {
    view: "team",
    canManage: user.role === "ADMIN" || user.role === "MANAGER",
    clientAccountId: project.clientAccountId,
    clientName: project.clientAccount.businessName,
    rows: await loadTrackerRows(project.clientAccountId),
  };
}
