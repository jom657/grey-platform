"use server";

import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { chooseVersionForPost, QA_TEMPLATE, settlePendingFinal, startPostQaVideo } from "@/lib/blog/qa-video";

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

export async function choosePostVersion(versionId: string): Promise<Result<{ rendering: boolean }>> {
  const { userId } = await requireAdminOrManager();
  try {
    return await chooseVersionForPost(versionId, userId);
  } catch (e) {
    return fail(e);
  }
}
