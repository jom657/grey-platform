// Post video dialog, server side: where a post's video can go, and posting it to
// the channels the team ticked. The click that ticks them is the approval; the
// channels are remembered on BlogVideo.autoShareChannels and posted as soon as
// each can go (now, when the final render lands, or when the post goes live on
// WordPress). Posting itself is the existing YouTube upload and Reel share code.
import prisma from "@/lib/prisma";
import { isYoutubeUploadConfigured } from "@/lib/youtube/oauth";
import { loadUploadInputs, uploadBlogVideo, uploadGate, type GateReason } from "@/lib/youtube/upload";
import { isMetaConfigured } from "@/lib/meta/graph";
import { loadShareInputs, shareGate, shareReel, type ShareGateReason } from "@/lib/meta/share";
import { chooseVersionForPost } from "@/lib/blog/qa-video";
import {
  canTick,
  channelState,
  isVideoChannel,
  planRemembered,
  VIDEO_CHANNELS,
  type ChannelBlock,
  type ChannelState,
  type VideoChannel,
} from "@/lib/blog/video-post-plan";

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

const YOUTUBE_BLOCK: Record<GateReason, ChannelBlock> = {
  NO_VIDEO: "NO_VIDEO",
  NOT_CONNECTED: "NOT_CONNECTED",
  BROKEN: "BROKEN",
  WAIT_WORDPRESS: "WAIT_WORDPRESS",
  UPLOADED: "DONE",
  UPLOADING: "GOING",
};
const REEL_BLOCK: Record<ShareGateReason, ChannelBlock> = {
  NO_VIDEO: "NO_VIDEO",
  NOT_CONNECTED: "NOT_CONNECTED",
  PICK_PAGE: "PICK_PAGE",
  BROKEN: "BROKEN",
  NO_INSTAGRAM: "NO_INSTAGRAM",
  WAIT_WORDPRESS: "WAIT_WORDPRESS",
  SHARED: "DONE",
  SHARING: "GOING",
  PROCESSING: "GOING",
};

export type ChannelView = {
  channel: VideoChannel;
  state: ChannelState;
  block: ChannelBlock | null;
  account: string | null;
  url: string | null;
  /** The last try failed with this (shown next to a channel that can be ticked again). */
  error: string | null;
};

/**
 * Each channel's block for this post. `assumeVideo` answers "could it go once
 * the video is ready" (the dialog, while the final may still be rendering).
 */
export async function videoChannels(postId: string, assumeVideo: boolean): Promise<ChannelView[] | null> {
  const [yt, meta] = await Promise.all([loadUploadInputs(postId), loadShareInputs(postId)]);
  if (!yt || !meta) return null;
  const now = new Date();
  const ytVideo = yt.video;
  const hasYtVideo = assumeVideo || !!(ytVideo && ytVideo.status === "READY" && ytVideo.driveFileId);
  const ytGate = uploadGate(
    {
      hasVideo: hasYtVideo,
      connection: yt.connection ? { lastError: yt.connection.lastError } : null,
      wpConfigured: meta.wpConfigured, // same WordPress check as the upload's own gate
      wpUrl: yt.post.wpUrl,
      youtubeStatus: ytVideo?.youtubeStatus ?? null,
      claimedAt: ytVideo?.youtubeClaimedAt ?? null,
    },
    now
  );
  const out: ChannelView[] = [];
  const ytBlock: ChannelBlock | null = !isYoutubeUploadConfigured() ? "NOT_SET_UP" : ytGate.ok ? null : YOUTUBE_BLOCK[ytGate.reason];
  out.push({
    channel: "YOUTUBE",
    state: channelState(ytBlock),
    block: ytBlock,
    account: yt.connection?.channelTitle ?? null,
    url: ytVideo?.youtubeUrl ?? null,
    error: ytVideo?.youtubeStatus === "FAILED" ? (ytVideo.youtubeError ?? null) : null,
  });

  const hasMetaVideo = assumeVideo || !!(meta.video && meta.video.status === "READY" && meta.video.driveFileId);
  for (const channel of ["FACEBOOK", "INSTAGRAM"] as const) {
    const s = meta.shares[channel];
    const gate = shareGate(
      channel,
      {
        hasVideo: hasMetaVideo,
        connection: meta.connection
          ? { pageId: meta.connection.pageId, igUserId: meta.connection.igUserId, lastError: meta.connection.lastError }
          : null,
        wpConfigured: meta.wpConfigured,
        wpUrl: meta.post.wpUrl,
        share: s ? { status: s.status, claimedAt: s.claimedAt } : null,
      },
      now
    );
    const block: ChannelBlock | null = !isMetaConfigured() ? "NOT_SET_UP" : gate.ok ? null : REEL_BLOCK[gate.reason];
    const account =
      channel === "FACEBOOK" ? (meta.connection?.pageName ?? null) : meta.connection?.igUsername ? `@${meta.connection.igUsername}` : null;
    out.push({
      channel,
      state: channelState(block),
      block,
      account,
      url: s?.url ?? null,
      error: s?.status === "FAILED" ? (s.error ?? null) : null,
    });
  }
  return out;
}

/**
 * Posts the remembered channels that can go now and keeps the ones still waiting
 * (final render, live post). Safe to call from anywhere: claims the list first,
 * and each upload / share claims its own row, so nothing goes out twice.
 */
export async function runRememberedVideoPosts(postId: string): Promise<void> {
  const row = await prisma.blogVideo.findUnique({
    where: { blogPostId: postId },
    select: { id: true, autoShareChannels: true, autoShareById: true },
  });
  if (!row || row.autoShareChannels.length === 0 || !row.autoShareById) return;
  const channels = await videoChannels(postId, false);
  if (!channels) return;
  const blockOf = (c: VideoChannel) => channels.find((x) => x.channel === c)?.block ?? null;
  const plan = planRemembered(row.autoShareChannels, blockOf);
  const claimed = await prisma.blogVideo.updateMany({
    where: { id: row.id, autoShareChannels: { equals: row.autoShareChannels } },
    data: { autoShareChannels: plan.keep },
  });
  if (claimed.count === 0) return; // someone else took this list
  for (const c of plan.post) {
    try {
      const r = c === "YOUTUBE" ? await uploadBlogVideo(postId, row.autoShareById) : await shareReel(postId, c, row.autoShareById);
      if (!r.ok) console.error(`[video-posts] ${c} for ${postId}: ${r.error}`);
    } catch (e) {
      console.error(`[video-posts] ${c} for ${postId} failed:`, msg(e));
    }
  }
}

export type PostVideoResult =
  | { ok: true; rendering: boolean; channels: VideoChannel[]; skipped: VideoChannel[] }
  | { ok: false; error: string };

/**
 * The dialog's one button: use this version (when it isn't the post's video yet)
 * and post to these channels as soon as each can go.
 */
export async function adoptAndPostVideo(
  postId: string,
  input: { versionId: string | null; channels: string[] },
  userId: string
): Promise<PostVideoResult> {
  const wanted = [...new Set(input.channels.filter(isVideoChannel))];
  const before = await prisma.blogVideo.findUnique({
    where: { blogPostId: postId },
    select: { status: true, videoVersionId: true, pendingRunId: true },
  });
  let rendering = !!before?.pendingRunId;
  const alreadyUsed = !!input.versionId && before?.status === "READY" && before.videoVersionId === input.versionId;
  if (input.versionId && !alreadyUsed && !rendering) {
    const r = await chooseVersionForPost(input.versionId, userId);
    if (!r.ok) return r;
    rendering = r.rendering;
  } else if (!input.versionId && !before) {
    return { ok: false, error: "Choose a version first" };
  }

  const views = (await videoChannels(postId, true)) ?? [];
  const allowed = wanted.filter((c) => {
    const v = views.find((x) => x.channel === c);
    return !!v && canTick(v.state);
  });
  const skipped = wanted.filter((c) => !allowed.includes(c));
  await prisma.blogVideo.update({
    where: { blogPostId: postId },
    data: { autoShareChannels: allowed, autoShareById: allowed.length ? userId : null },
  });
  if (allowed.length && !rendering) {
    // Uploads take a while; the list shows "Posting" and picks up the result.
    void runRememberedVideoPosts(postId).catch((e) => console.error("[video-posts] posting failed:", msg(e)));
  }
  return { ok: true, rendering, channels: allowed, skipped };
}

export { VIDEO_CHANNELS };
