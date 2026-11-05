// Tracker rows for the Content list and the client's view: topics joined to posts,
// placements and per-client connections. Server only; callers check access.
import prisma from "@/lib/prisma";
import { countWords } from "@/lib/blog/validate";
import { getBlogWpCreds } from "@/lib/blog/config";
import { buildTrackerRows, type TrackerRow } from "@/lib/blog/tracker";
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

export async function loadTrackerRows(clientAccountId?: string): Promise<TrackerRow[]> {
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
