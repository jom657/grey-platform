"use server";

import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { isStale, startBlogVideo, VideoJobError } from "@/lib/blog/video/job";
import type { VideoTemplate } from "@/lib/blog/video/prompt";

// Blog post → Video (Tools → Content post panel). Every team role; clients never.

export type BlogVideoView = {
  status: "RENDERING" | "READY" | "FAILED";
  template: string | null;
  title: string | null;
  caption: string | null;
  hashtags: string[];
  notes: string | null;
  error: string | null;
  driveUrl: string | null;
  hasThumbnail: boolean;
  onWordPress: boolean;
  /** The live blog post, once published: goes into the video's YouTube description. */
  blogUrl: string | null;
  startedAt: Date;
  finishedAt: Date | null;
};

export async function getBlogVideo(postId: string): Promise<BlogVideoView | null> {
  await requireAdminOrManager();
  const v = await prisma.blogVideo.findUnique({ where: { blogPostId: postId }, include: { blogPost: { select: { wpUrl: true } } } });
  if (!v) return null;
  // Video editor rows follow their run (blog-qa-video.ts), not the old job timeout.
  const stale = v.template !== "video-editor" && isStale(v);
  return {
    status: stale ? "FAILED" : (v.status as BlogVideoView["status"]),
    template: v.template,
    title: v.title,
    caption: v.caption,
    hashtags: Array.isArray(v.hashtags) ? (v.hashtags as string[]) : [],
    notes: v.notes,
    error: stale ? "The video run stopped without finishing (it took too long or the server restarted). Try again." : v.error,
    driveUrl: v.driveUrl,
    hasThumbnail: !!v.thumbDriveFileId,
    onWordPress: !!v.wpUrl,
    blogUrl: v.blogPost.wpUrl,
    startedAt: v.startedAt,
    finishedAt: v.finishedAt,
  };
}

export async function makeBlogVideo(
  postId: string,
  template?: VideoTemplate | null
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { userId } = await requireAdminOrManager();
  try {
    await startBlogVideo(postId, { userId, template: template ?? null });
    return { ok: true };
  } catch (e) {
    if (e instanceof VideoJobError) return { ok: false, error: e.message };
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Take the video off the post (the file stays in the client's Drive). Not once it is on WordPress. */
export async function removeBlogVideo(postId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireAdminOrManager();
  const v = await prisma.blogVideo.findUnique({ where: { blogPostId: postId }, select: { id: true, wpUrl: true, status: true, startedAt: true } });
  if (!v) return { ok: true };
  if (v.wpUrl) return { ok: false, error: "The video is already on WordPress. Remove it there." };
  if (v.status === "RENDERING" && !isStale(v)) return { ok: false, error: "Wait for the video to finish first" };
  await prisma.blogVideo.delete({ where: { id: v.id } });
  return { ok: true };
}
