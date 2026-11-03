// Share a blog post's adopted Q&A Short as a Facebook / Instagram Reel. Only
// ever runs from a team member's click (the approval): no cron, no queue, no
// auto-retry. Same claim pattern as the YouTube upload (src/lib/youtube/upload.ts).
// An Instagram Reel that is still processing after ~2 minutes is finished the
// next time the Video card loads (reconcileInstagramShares).
import type { BlogVideoShare } from "@prisma/client";
import prisma from "@/lib/prisma";
import { decryptPageToken, getMetaConnection, markMetaBroken } from "@/lib/meta/connection";
import { MetaError, META_BROKEN } from "@/lib/meta/errors";
import { publicMediaUrl } from "@/lib/meta/public-media";
import { buildReelCaptions } from "@/lib/meta/captions";
import { facebookReelPublished, publishFacebookReel, reelUrl } from "@/lib/meta/reels";
import { createIgContainer, publishIgContainer, waitForIgContainer } from "@/lib/meta/instagram";
import { cityStateFromAddress } from "@/lib/youtube/upload";
import { localMapFor } from "@/lib/blog/template/map";
import { notifyDiscord } from "@/lib/notifications/discord";

import { SHARE_GATE_MESSAGE, type ReelChannel, type ShareGateReason } from "@/lib/meta/share-messages";

export { REEL_CHANNELS, SHARE_GATE_MESSAGE, type ReelChannel, type ShareGateReason } from "@/lib/meta/share-messages";
export const STALE_SHARE_MS = 30 * 60 * 1000;

export type ShareResult = { ok: true; url: string | null; processing: boolean } | { ok: false; error: string };

export function shareGate(
  channel: ReelChannel,
  input: {
    hasVideo: boolean;
    connection: { pageId: string | null; igUserId: string | null; lastError: string | null } | null;
    wpConfigured: boolean;
    wpUrl: string | null;
    share: { status: string; claimedAt: Date | null } | null;
  },
  now: Date
): { ok: true } | { ok: false; reason: ShareGateReason } {
  if (!input.hasVideo) return { ok: false, reason: "NO_VIDEO" };
  const s = input.share;
  if (s?.status === "SHARED") return { ok: false, reason: "SHARED" };
  if (s?.status === "PROCESSING") return { ok: false, reason: "PROCESSING" };
  if (s?.status === "SHARING" && s.claimedAt && now.getTime() - s.claimedAt.getTime() < STALE_SHARE_MS)
    return { ok: false, reason: "SHARING" };
  const c = input.connection;
  if (!c) return { ok: false, reason: "NOT_CONNECTED" };
  if (!c.pageId) return { ok: false, reason: "PICK_PAGE" };
  if (c.lastError) return { ok: false, reason: "BROKEN" };
  if (channel === "INSTAGRAM" && !c.igUserId) return { ok: false, reason: "NO_INSTAGRAM" };
  if (input.wpConfigured && !input.wpUrl) return { ok: false, reason: "WAIT_WORDPRESS" };
  return { ok: true };
}

/** Everything a share needs, loaded once (also used for the card's preview). */
export async function loadShareInputs(postId: string) {
  const post = await prisma.blogPost.findUnique({
    where: { id: postId },
    select: {
      id: true,
      title: true,
      metaDescription: true,
      wpUrl: true,
      localArea: true,
      clientAccountId: true,
      clientAccount: { select: { businessName: true, phone: true, address: true } },
      video: { select: { id: true, status: true, driveFileId: true, caption: true, hashtags: true, shares: true } },
    },
  });
  if (!post) return null;
  const [connection, cfg] = await Promise.all([
    getMetaConnection(post.clientAccountId),
    prisma.blogAutomationConfig.findUnique({
      where: { clientAccountId: post.clientAccountId },
      select: { wpSiteUrl: true, wpUsername: true, wpAppPasswordEnc: true },
    }),
  ]);
  const wpConfigured = !!(cfg?.wpSiteUrl && cfg.wpUsername && cfg.wpAppPasswordEnc);
  const list = (post.video?.shares ?? []) as BlogVideoShare[];
  const shares: Record<ReelChannel, BlogVideoShare | null> = {
    FACEBOOK: list.find((s) => s.channel === "FACEBOOK") ?? null,
    INSTAGRAM: list.find((s) => s.channel === "INSTAGRAM") ?? null,
  };
  return { post, video: post.video, connection, wpConfigured, shares };
}

type Inputs = NonNullable<Awaited<ReturnType<typeof loadShareInputs>>>;

export function gateFor(i: Inputs, channel: ReelChannel, now = new Date()) {
  const v = i.video;
  return shareGate(
    channel,
    {
      hasVideo: !!(v && v.status === "READY" && v.driveFileId),
      connection: i.connection ? { pageId: i.connection.pageId, igUserId: i.connection.igUserId, lastError: i.connection.lastError } : null,
      wpConfigured: i.wpConfigured,
      wpUrl: i.post.wpUrl,
      share: i.shares[channel] ? { status: i.shares[channel]!.status, claimedAt: i.shares[channel]!.claimedAt } : null,
    },
    now
  );
}

export async function captionsFor(post: Inputs["post"]) {
  const map = await localMapFor(post.clientAccountId, post.localArea);
  const v = post.video;
  return buildReelCaptions({
    caption: v?.caption ?? null,
    metaDescription: post.metaDescription,
    businessName: post.clientAccount.businessName,
    phone: post.clientAccount.phone,
    cityState: cityStateFromAddress(post.clientAccount.address),
    postUrl: post.wpUrl,
    mapsUri: map?.mapsUri ?? null,
    hashtags: Array.isArray(v?.hashtags) ? (v.hashtags as unknown[]).map(String) : [],
  });
}

const key = (blogVideoId: string, channel: ReelChannel) => ({ blogVideoId_channel: { blogVideoId, channel } });
const label = (c: ReelChannel) => (c === "FACEBOOK" ? "Facebook" : "Instagram");

async function failShare(blogVideoId: string, channel: ReelChannel, connectionId: string, e: unknown): Promise<string> {
  let error: string;
  if (e instanceof MetaError && e.kind === "AUTH") {
    await markMetaBroken(connectionId);
    error = META_BROKEN;
  } else {
    error = e instanceof Error ? e.message : String(e);
  }
  await prisma.blogVideoShare.update({ where: key(blogVideoId, channel), data: { status: "FAILED", error } });
  return error;
}

async function markShared(blogVideoId: string, channel: ReelChannel, externalId: string, url: string | null, userId: string | null, business: string) {
  await prisma.blogVideoShare.update({
    where: key(blogVideoId, channel),
    data: { status: "SHARED", externalId, url, error: null, sharedAt: new Date(), ...(userId ? { sharedById: userId } : {}) },
  });
  void notifyDiscord("blog-syndication", { content: `🎬 ${business}: Short shared as a ${label(channel)} Reel ${url ?? ""}`.trim() });
}

export async function shareReel(postId: string, channel: ReelChannel, userId: string): Promise<ShareResult> {
  const i = await loadShareInputs(postId);
  if (!i) return { ok: false, error: "Post not found" };
  const gate = gateFor(i, channel);
  if (!gate.ok) return { ok: false, error: SHARE_GATE_MESSAGE[gate.reason] };
  const { post, video, connection } = i;
  if (!video || !connection?.pageId) return { ok: false, error: SHARE_GATE_MESSAGE.NO_VIDEO };

  // Claim: make sure the row exists, then take it only from FAILED or a stale SHARING.
  const now = new Date();
  await prisma.blogVideoShare.createMany({ data: [{ blogVideoId: video.id, channel, status: "FAILED" }], skipDuplicates: true });
  const claimed = await prisma.blogVideoShare.updateMany({
    where: {
      blogVideoId: video.id,
      channel,
      OR: [
        { status: "FAILED" },
        { status: "SHARING", claimedAt: { lt: new Date(now.getTime() - STALE_SHARE_MS) } },
        { status: "SHARING", claimedAt: null },
      ],
    },
    // externalId / containerId are kept: an earlier attempt may have gone live
    // after its last answer timed out, and the retry checks them first.
    data: { status: "SHARING", claimedAt: now, error: null },
  });
  if (claimed.count === 0) return { ok: false, error: SHARE_GATE_MESSAGE.SHARING };

  const business = post.clientAccount.businessName;
  const earlier = i.shares[channel];
  try {
    const pageToken = decryptPageToken(connection);

    if (channel === "FACEBOOK") {
      if (earlier?.externalId && (await facebookReelPublished(earlier.externalId, pageToken))) {
        const url = reelUrl(earlier.externalId);
        await markShared(video.id, channel, earlier.externalId, url, userId, business);
        return { ok: true, url, processing: false };
      }
      const captions = await captionsFor(post);
      const r = await publishFacebookReel({
        pageId: connection.pageId,
        pageToken,
        videoUrl: publicMediaUrl("video", video.id),
        description: captions.facebook,
        onStarted: async (videoId) => {
          await prisma.blogVideoShare.update({ where: key(video.id, channel), data: { externalId: videoId } });
        },
      });
      await markShared(video.id, channel, r.videoId, r.url, userId, business);
      return { ok: true, url: r.url, processing: false };
    }

    const igUserId = connection.igUserId!;
    if (earlier?.containerId) {
      const state = await waitForIgContainer(earlier.containerId, pageToken, { timeoutMs: 0 }).catch(() => null);
      if (state === "PUBLISHED") {
        await markShared(video.id, channel, earlier.containerId, earlier.url, userId, business);
        return { ok: true, url: earlier.url, processing: false };
      }
      if (state === "IN_PROGRESS") {
        await prisma.blogVideoShare.update({ where: key(video.id, channel), data: { status: "PROCESSING" } });
        return { ok: true, url: null, processing: true };
      }
      if (state === "FINISHED") {
        const r = await publishIgContainer(igUserId, pageToken, earlier.containerId);
        await markShared(video.id, channel, r.mediaId, r.url, userId, business);
        return { ok: true, url: r.url, processing: false };
      }
      // Errored / expired / unreadable: start over with a new container.
    }
    const captions = await captionsFor(post);
    const videoUrl = publicMediaUrl("video", video.id);
    const containerId = await createIgContainer({
      igUserId,
      pageToken,
      params: { media_type: "REELS", video_url: videoUrl, caption: captions.instagram, share_to_feed: "true" },
    });
    await prisma.blogVideoShare.update({ where: key(video.id, channel), data: { containerId, sharedById: userId } });
    const state = await waitForIgContainer(containerId, pageToken);
    if (state === "PUBLISHED") {
      await markShared(video.id, channel, containerId, null, userId, business);
      return { ok: true, url: null, processing: false };
    }
    if (state === "IN_PROGRESS") {
      await prisma.blogVideoShare.update({ where: key(video.id, channel), data: { status: "PROCESSING" } });
      return { ok: true, url: null, processing: true };
    }
    const r = await publishIgContainer(igUserId, pageToken, containerId);
    await markShared(video.id, channel, r.mediaId, r.url, userId, business);
    return { ok: true, url: r.url, processing: false };
  } catch (e) {
    return { ok: false, error: await failShare(video.id, channel, connection.id, e) };
  }
}

/** Finish Instagram Reels that were still processing (called when the Video card loads). */
export async function reconcileInstagramShares(postId: string): Promise<void> {
  const i = await loadShareInputs(postId);
  const s = i?.shares.INSTAGRAM;
  if (!i || !s || s.status !== "PROCESSING" || !s.containerId || !i.video || !i.connection?.igUserId) return;
  const claimed = await prisma.blogVideoShare.updateMany({
    where: { id: s.id, status: "PROCESSING" },
    data: { status: "SHARING", claimedAt: new Date() },
  });
  if (claimed.count === 0) return;
  try {
    const pageToken = decryptPageToken(i.connection);
    const state = await waitForIgContainer(s.containerId, pageToken, { timeoutMs: 0 });
    if (state === "IN_PROGRESS") {
      await prisma.blogVideoShare.update({ where: key(i.video.id, "INSTAGRAM"), data: { status: "PROCESSING" } });
      return;
    }
    if (state === "PUBLISHED") {
      await markShared(i.video.id, "INSTAGRAM", s.containerId, s.url, null, i.post.clientAccount.businessName);
      return;
    }
    const r = await publishIgContainer(i.connection.igUserId, pageToken, s.containerId);
    await markShared(i.video.id, "INSTAGRAM", r.mediaId, r.url, null, i.post.clientAccount.businessName);
  } catch (e) {
    await failShare(i.video.id, "INSTAGRAM", i.connection.id, e);
  }
}
