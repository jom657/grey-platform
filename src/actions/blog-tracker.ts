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
import { countLive } from "@/lib/blog/placements";
import { needsYouCounts, type NeedsYouKey } from "@/lib/blog/needs-you";
import { isMetaConfigured } from "@/lib/meta/graph";
import { isYoutubeUploadConfigured } from "@/lib/youtube/oauth";
import type { SocialChannel } from "@prisma/client";

type Connections = { wordpressConfigured: boolean; wpSiteUrl: string | null; youtube: boolean; facebook: boolean; instagram: boolean };

/** Per client: WordPress set up, YouTube / Facebook / Instagram usable (same tests the publish paths use). */
async function loadConnections(clientAccountIds: string[]): Promise<Map<string, Connections>> {
  const ids = [...new Set(clientAccountIds)];
  const out = new Map<string, Connections>();
  if (!ids.length) return out;
  const [configs, yts, metas] = await Promise.all([
    prisma.blogAutomationConfig.findMany({
      where: { clientAccountId: { in: ids } },
      select: { clientAccountId: true, wpSiteUrl: true, wpUsername: true, wpAppPasswordEnc: true },
    }),
    prisma.youtubeConnection.findMany({ where: { clientAccountId: { in: ids } }, select: { clientAccountId: true, lastError: true } }),
    prisma.metaConnection.findMany({
      where: { clientAccountId: { in: ids } },
      select: { clientAccountId: true, pageId: true, pageTokenEnc: true, igUserId: true, lastError: true },
    }),
  ]);
  const ytOn = isYoutubeUploadConfigured();
  const metaOn = isMetaConfigured();
  for (const id of ids) {
    const c = configs.find((x) => x.clientAccountId === id);
    const y = yts.find((x) => x.clientAccountId === id);
    const m = metas.find((x) => x.clientAccountId === id);
    const fb = metaOn && !!m?.pageId && !!m.pageTokenEnc && !m.lastError;
    out.set(id, {
      wordpressConfigured: !!c && !!getBlogWpCreds(c),
      wpSiteUrl: c?.wpSiteUrl ?? null,
      youtube: ytOn && !!y && !y.lastError,
      facebook: fb,
      instagram: fb && !!m?.igUserId,
    });
  }
  return out;
}

const wpEditUrl = (site: string | null, postId: number | null) =>
  site && postId ? `${site.replace(/\/+$/, "")}/wp-admin/post.php?post=${postId}&action=edit` : null;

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
        wpPostId: true,
        error: true,
        clientAccount: { select: { businessName: true } },
        socialPosts: {
          select: { channel: true, status: true, url: true, error: true, publishedAt: true, markedPostedById: true, text: true },
        },
        video: {
          select: {
            status: true,
            youtubeStatus: true,
            youtubeUrl: true,
            youtubeError: true,
            youtubeUploadedAt: true,
            shares: { select: { channel: true, status: true, url: true, error: true, sharedAt: true } },
          },
        },
        videoProject: { select: { id: true } },
      },
    }),
  ]);
  const conns = await loadConnections(posts.map((p) => p.clientAccountId));
  return buildTrackerRows(
    topics.map(({ clientAccount, ...t }) => ({ ...t, clientName: clientAccount.businessName })),
    posts.map(({ clientAccount, html, socialPosts, video, videoProject, wpPostId, error, ...p }) => {
      const c = conns.get(p.clientAccountId)!;
      const manualTexts: Partial<Record<SocialChannel, string>> = {};
      for (const s of socialPosts) if (s.status === "MANUAL") manualTexts[s.channel] = s.text;
      return {
        ...p,
        clientName: clientAccount.businessName,
        wordCount: countWords(html),
        placementInput: {
          status: p.status,
          wpPostId,
          wpUrl: p.wpUrl,
          publishedAt: p.publishedAt,
          error,
          wordpressConfigured: c.wordpressConfigured,
          socialPosts: socialPosts.map((s) => ({
            channel: s.channel,
            status: s.status,
            url: s.url,
            error: s.error,
            publishedAt: s.publishedAt,
            markedPostedById: s.markedPostedById,
          })),
          video,
          connections: { youtube: c.youtube, facebook: c.facebook, instagram: c.instagram },
        },
        wpEditUrl: wpEditUrl(c.wpSiteUrl, wpPostId),
        videoProjectId: videoProject?.id ?? null,
        manualTexts,
      };
    })
  );
}

async function pendingKeywordLists(clientAccountId?: string): Promise<number> {
  return prisma.blogKeywordResearch.count({ where: { status: "PENDING_APPROVAL", ...(clientAccountId ? { clientAccountId } : {}) } });
}

export type TrackerData = { rows: TrackerRow[]; needsYou: Record<NeedsYouKey, number> };

/** Tools → Content → Tracker (team). */
export async function getBlogTracker(clientAccountId?: string): Promise<TrackerData> {
  await requireAdminOrManager();
  const [rows, lists] = await Promise.all([loadTrackerRows(clientAccountId), pendingKeywordLists(clientAccountId)]);
  return { rows, needsYou: needsYouCounts(rows, lists) };
}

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
      canManage: boolean;
      canEditSettings: boolean;
      clientAccountId: string;
      clientName: string;
      rows: TrackerRow[];
      needsYou: Record<NeedsYouKey, number>;
    };

/**
 * Project page → Content tab. Team roles see the full tracker (ADMIN/MANAGER can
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

  const [teamRows, lists] = await Promise.all([loadTrackerRows(project.clientAccountId), pendingKeywordLists(project.clientAccountId)]);
  return {
    view: "team",
    canManage: true, // every team role runs research / posts (server actions block CLIENT)
    canEditSettings: true, // every team role can change Blog settings and connect accounts
    clientAccountId: project.clientAccountId,
    clientName: project.clientAccount.businessName,
    rows: teamRows,
    needsYou: needsYouCounts(teamRows, lists),
  };
}
