"use server";

import prisma from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { previewBlogHtml } from "@/lib/blog/media";
import { renderDesignedPost } from "@/lib/blog/template/post";
import { getBlogWpCreds } from "@/lib/blog/config";
import type { ResearchRow } from "@/lib/blog/research/score";
import { clientTrackerRows, type ClientTrackerRow } from "@/lib/blog/tracker";
import { loadTrackerRows } from "@/lib/blog/tracker-load";
import { loadContentData } from "@/lib/blog/content-data";
import type { ContentData } from "@/lib/blog/content-row";
import { countLive } from "@/lib/blog/placements";

/** A draft the team shared with the client (project → Content tab). */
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
      /** Live placements: this calendar month (Manila) and all time. */
      counts: { thisMonth: number; thisMonthPosts: number; allTime: number };
      drafts: ClientDraft[];
      keywordLists: ClientKeywordList[];
      canPostNow: boolean;
    }
  | {
      view: "team";
      clientAccountId: string;
      clientName: string;
      content: ContentData;
    };

/**
 * Project page → Content tab. Team roles get the Content list. CLIENT users only for their own linked, active project, and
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
    const clientRows = clientTrackerRows(rows);
    return {
      view: "client",
      clientName: project.clientAccount.businessName,
      rows: clientRows,
      counts: countLive(clientRows.map((r) => r.placements), new Date()),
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
    clientAccountId: project.clientAccountId,
    clientName: project.clientAccount.businessName,
    content: await loadContentData(project.clientAccountId),
  };
}
