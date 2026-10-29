"use server";

import prisma from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { countWords } from "@/lib/blog/validate";
import { previewBlogHtml } from "@/lib/blog/media";
import { renderDesignedPost } from "@/lib/blog/template/post";
import { getBlogWpCreds } from "@/lib/blog/config";
import type { ResearchRow } from "@/lib/blog/research/score";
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
        kind: true,
        localArea: true,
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

/** A draft the team shared with the client (project → Blog tab). */
export type ClientDraft = {
  id: string;
  title: string;
  metaDescription: string;
  html: string;
  /** html is the agency blog template (show it on a white page). */
  designed: boolean;
  status: "CLIENT_REVIEW" | "CHANGES_REQUESTED" | "APPROVED";
  clientFeedback: string | null;
  sharedWithClientAt: Date | null;
};

/** A keyword list waiting for approval, without scores or SERP signals. */
export type ClientKeywordList = {
  id: string;
  createdAt: Date;
  keywords: { keyword: string; workingTitle: string; angle: string | null; tier: "TIER_1" | "TIER_2" }[];
};

export type ProjectBlogData =
  | { view: "none" }
  | {
      view: "client";
      clientName: string;
      rows: ClientTrackerRow[];
      drafts: ClientDraft[];
      keywordLists: ClientKeywordList[];
      canPostNow: boolean;
    }
  | {
      view: "team";
      canManage: boolean;
      canEditSettings: boolean;
      clientAccountId: string;
      clientName: string;
      rows: TrackerRow[];
    };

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
    const clientAccountId = project.clientAccountId;
    const [rows, drafts, lists, config] = await Promise.all([
      loadTrackerRows(clientAccountId),
      prisma.blogPost.findMany({
        where: { clientAccountId, status: { in: ["CLIENT_REVIEW", "CHANGES_REQUESTED", "APPROVED"] } },
        orderBy: { sharedWithClientAt: "desc" },
        select: {
          id: true,
          title: true,
          metaDescription: true,
          html: true,
          media: true,
          doc: true,
          status: true,
          clientFeedback: true,
          sharedWithClientAt: true,
          kind: true,
          localArea: true,
        },
      }),
      prisma.blogKeywordResearch.findMany({
        where: { clientAccountId, status: "PENDING_APPROVAL" },
        orderBy: { createdAt: "desc" },
        select: { id: true, createdAt: true, rows: true },
      }),
      prisma.blogAutomationConfig.findUnique({
        where: { clientAccountId },
        select: { wpSiteUrl: true, wpUsername: true, wpAppPasswordEnc: true },
      }),
    ]);
    return {
      view: "client",
      clientName: project.clientAccount.businessName,
      rows: clientTrackerRows(rows),
      drafts: (await Promise.all(
        drafts.map(async ({ media, doc, kind, localArea, ...d }) => {
          const designed = await renderDesignedPost({ id: d.id, clientAccountId, doc, media, kind, localArea }, "preview").catch(() => null);
          return { ...d, designed: !!designed, html: designed?.html ?? previewBlogHtml({ id: d.id, html: d.html, media }) };
        })
      )) as ClientDraft[],
      keywordLists: lists.map((l) => ({
        id: l.id,
        createdAt: l.createdAt,
        keywords: (l.rows as ResearchRow[])
          .filter((r) => r.tier !== "SKIP")
          .sort((a, b) => b.score - a.score)
          .map((r) => ({ keyword: r.keyword, workingTitle: r.workingTitle, angle: r.angle, tier: r.tier as "TIER_1" | "TIER_2" })),
      })),
      canPostNow: !!config && !!getBlogWpCreds(config),
    };
  }

  return {
    view: "team",
    canManage: true, // every team role runs research / posts (server actions block CLIENT)
    canEditSettings: user.role === "ADMIN" || user.role === "MANAGER",
    clientAccountId: project.clientAccountId,
    clientName: project.clientAccount.businessName,
    rows: await loadTrackerRows(project.clientAccountId),
  };
}
