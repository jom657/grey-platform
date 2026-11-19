"use server";

import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { revalidatePath } from "next/cache";
import { chooseVersionForPost, QA_TEMPLATE, settlePendingFinal, startPostQaVideo } from "@/lib/blog/qa-video";
import { adoptAndPostVideo, videoChannels, type ChannelView, type PostVideoResult } from "@/lib/blog/video-posts";
import { isVideoChannel, type VideoChannel } from "@/lib/blog/video-post-plan";

// Blog post → Q&A video (post panel Video card), made in the video editor. Every team role; clients never.

export type PostQaVideoView = {
  onWordPress: boolean;
  project: { id: string; running: boolean } | null;
  latest: { id: string; number: number; kind: "DRAFT" | "FINAL"; createdAt: Date } | null;
  /** The adopted version's number when the post's video came from this project. */
  usedVersionNumber: number | null;
  /** A FINAL render for the post is on its way. */
  makingFinal: boolean;
};

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const fail = (e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) });

export async function getPostQaVideo(postId: string): Promise<PostQaVideoView> {
  await requireAdminOrManager();
  await settlePendingFinal(postId).catch(() => undefined);
  const post = await prisma.blogPost.findUnique({
    where: { id: postId },
    select: {
      wpPostId: true,
      video: { select: { template: true, pendingRunId: true, videoVersionId: true } },
      videoProject: {
        select: {
          id: true,
          status: true,
          versions: { orderBy: { number: "desc" }, take: 1, select: { id: true, number: true, kind: true, createdAt: true } },
        },
      },
    },
  });
  const p = post?.videoProject ?? null;
  const used = post?.video?.template === QA_TEMPLATE && post.video.videoVersionId
    ? await prisma.videoVersion.findUnique({ where: { id: post.video.videoVersionId }, select: { number: true } })
    : null;
  const latest = p?.versions[0] ?? null;
  return {
    onWordPress: !!post?.wpPostId,
    project: p ? { id: p.id, running: p.status === "RUNNING" } : null,
    latest: latest ? { ...latest, kind: latest.kind === "FINAL" ? "FINAL" : "DRAFT" } : null,
    usedVersionNumber: used?.number ?? null,
    makingFinal: !!post?.video?.pendingRunId,
  };
}

export async function makePostQaVideo(postId: string): Promise<Result<{ projectId: string }>> {
  const { userId } = await requireAdminOrManager();
  try {
    return await startPostQaVideo(postId, userId);
  } catch (e) {
    return fail(e);
  }
}

export type PostVideoDialogView = {
  title: string;
  clientAccountId: string;
  onWordPress: boolean;
  project: { id: string; running: boolean } | null;
  /** Newest first. */
  versions: { id: string; number: number; kind: "DRAFT" | "FINAL"; createdAt: Date }[];
  /** The version that is the post's video now (READY). */
  usedVersionId: string | null;
  /** The post has a finished video (from the editor or the older video flow). */
  hasVideo: boolean;
  makingFinal: boolean;
  /** Channels ticked earlier that are still waiting (final render or live post). */
  waiting: VideoChannel[];
  channels: ChannelView[];
};

/** Everything the Post video dialog shows. */
export async function getPostVideoDialog(postId: string): Promise<PostVideoDialogView | null> {
  await requireAdminOrManager();
  await settlePendingFinal(postId).catch(() => undefined);
  const post = await prisma.blogPost.findUnique({
    where: { id: postId },
    select: {
      title: true,
      clientAccountId: true,
      wpPostId: true,
      video: { select: { status: true, pendingRunId: true, videoVersionId: true, autoShareChannels: true } },
      videoProject: {
        select: {
          id: true,
          status: true,
          versions: { orderBy: { number: "desc" }, take: 20, select: { id: true, number: true, kind: true, createdAt: true } },
        },
      },
    },
  });
  if (!post) return null;
  const channels = (await videoChannels(postId, true)) ?? [];
  const v = post.video;
  return {
    title: post.title,
    clientAccountId: post.clientAccountId,
    onWordPress: !!post.wpPostId,
    project: post.videoProject ? { id: post.videoProject.id, running: post.videoProject.status === "RUNNING" } : null,
    versions: (post.videoProject?.versions ?? []).map((x) => ({ ...x, kind: x.kind === "FINAL" ? "FINAL" : "DRAFT" })),
    usedVersionId: v?.status === "READY" ? v.videoVersionId : null,
    hasVideo: v?.status === "READY",
    makingFinal: !!v?.pendingRunId,
    waiting: (v?.autoShareChannels ?? []).filter(isVideoChannel),
    channels,
  };
}

/** The dialog's button: use this version and post it to these channels as soon as each can go. */
export async function postBlogVideo(postId: string, versionId: string | null, channels: string[]): Promise<PostVideoResult> {
  const { userId } = await requireAdminOrManager();
  try {
    const r = await adoptAndPostVideo(postId, { versionId, channels }, userId);
    revalidatePath("/tools/content");
    return r;
  } catch (e) {
    return fail(e);
  }
}

export async function choosePostVersion(versionId: string): Promise<Result<{ rendering: boolean }>> {
  const { userId } = await requireAdminOrManager();
  try {
    return await chooseVersionForPost(versionId, userId);
  } catch (e) {
    return fail(e);
  }
}
