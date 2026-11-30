// Blog post → Q&A video: the post's Video card makes a video editor project from
// the post (preset "Blog → Q&A short") and "Use this version" makes a FINAL the
// post's video: copied to the client's Media/Edited Videos and stored on BlogVideo,
// which publish.ts embeds unchanged. Only for posts not on WordPress yet.
import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { startRun, submitTurn, VideoEditorError } from "@/lib/video-editor/run";
import { ensureOutputFolder } from "@/lib/video-editor/sources";
import { driveFileMeta } from "@/lib/video-editor/drive-upload";
import { clientDriveRoot, downloadFile, editedVideosFolders, uploadReplace } from "@/lib/blog/video/drive";
import { videoFileName } from "@/lib/blog/video/lint";

export const QA_PRESET_NAME = "Blog → Q&A short";
export const QA_TEMPLATE = "video-editor";
const FIRST_MESSAGE = "Make the Q&A short for this blog post.";

type Fail = { ok: false; error: string };
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Drive ids of the post's photos (in-body photo items + the featured image). Graphics and videos are left out. */
export function postPhotoIds(post: { media: unknown; imageDriveFileId: string | null }): string[] {
  const items = Array.isArray(post.media) ? (post.media as { kind?: unknown; driveFileId?: unknown }[]) : [];
  const ids = items.filter((m) => m?.kind === "photo" && typeof m.driveFileId === "string").map((m) => m.driveFileId as string);
  if (post.imageDriveFileId) ids.push(post.imageDriveFileId);
  return [...new Set(ids)];
}

export async function startPostQaVideo(postId: string, userId: string): Promise<{ ok: true; projectId: string } | Fail> {
  const post = await prisma.blogPost.findUnique({
    where: { id: postId },
    select: { id: true, title: true, clientAccountId: true, wpPostId: true, media: true, imageDriveFileId: true },
  });
  if (!post) return { ok: false, error: "Post not found" };
  if (post.wpPostId) return { ok: false, error: "This post is on WordPress already. Use Tools → Video editor for live posts." };
  const existing = await prisma.videoProject.findUnique({ where: { blogPostId: postId }, select: { id: true } });
  if (existing) return { ok: true, projectId: existing.id };
  const preset = await prisma.videoPreset.findFirst({ where: { name: QA_PRESET_NAME } });
  if (!preset) return { ok: false, error: `The ${QA_PRESET_NAME} preset is missing` };

  const sources = [];
  for (const [i, id] of postPhotoIds(post).entries()) {
    const meta = await driveFileMeta(id, { clientAccountId: post.clientAccountId }).catch(() => null);
    if (!meta || !meta.mimeType?.startsWith("image/")) continue;
    sources.push({ driveFileId: id, name: `Post photo ${i + 1}`, mimeType: meta.mimeType, sizeBytes: BigInt(meta.size ?? 0), kind: "IMAGE", folder: "Blog post" });
  }
  const title = post.title.trim().slice(0, 100) || "Blog Q&A video";
  let projectId: string;
  try {
    const project = await prisma.videoProject.create({
      data: {
        title,
        createdById: userId,
        clientAccountId: post.clientAccountId,
        presetId: preset.id,
        blogPostId: post.id,
        settings: {
          aspectRatio: preset.aspectRatio,
          targetSeconds: preset.targetSeconds,
          style: preset.style,
          captionStyle: preset.captionStyle,
          music: preset.music,
        },
        instructions: null,
        referenceUrl: null,
        sourceLinks: [],
        outputDriveFolderId: await ensureOutputFolder(title, { clientAccountId: post.clientAccountId }),
        clientDriveFolderId: await clientDriveRoot(post.clientAccountId),
        sources: { create: sources },
      },
    });
    projectId = project.id;
  } catch (e) {
    // Double click: the other request made it first.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const other = await prisma.videoProject.findUnique({ where: { blogPostId: postId }, select: { id: true } });
      if (other) return { ok: true, projectId: other.id };
    }
    throw e;
  }
  try {
    await submitTurn(projectId, { userId, message: FIRST_MESSAGE });
  } catch (e) {
    // The project exists; the message waits (paused / daily cap) like New video.
    if (!(e instanceof VideoEditorError)) throw e;
  }
  return { ok: true, projectId };
}

async function versionWithPost(versionId: string) {
  const v = await prisma.videoVersion.findUnique({
    where: { id: versionId },
    select: { id: true, projectId: true, number: true, kind: true, driveFileId: true, thumbDriveFileId: true, project: { select: { id: true, blogPostId: true } } },
  });
  if (!v?.project.blogPostId) return null;
  const post = await prisma.blogPost.findUnique({ where: { id: v.project.blogPostId }, select: { id: true, title: true, clientAccountId: true, wpPostId: true } });
  return post ? { v, post } : null;
}

/** "Use this version": a FINAL is adopted now; a draft gets a FINAL render, adopted when it registers. */
export async function chooseVersionForPost(versionId: string, userId: string): Promise<{ ok: true; rendering: boolean } | Fail> {
  const found = await versionWithPost(versionId);
  if (!found) return { ok: false, error: "This video isn't linked to a blog post" };
  const { v, post } = found;
  if (post.wpPostId) return { ok: false, error: "This post is on WordPress already." };
  if (v.kind === "FINAL") {
    // Any final can be used: it's only a file copy.
    await adoptVersion(v.id);
    return { ok: true, rendering: false };
  }
  // A draft becomes a final through the editor's FINAL run, which renders the latest state.
  const latest = await prisma.videoVersion.findFirst({ where: { projectId: v.projectId }, orderBy: { number: "desc" }, select: { id: true } });
  if (latest?.id !== v.id) return { ok: false, error: "Only the latest draft can be made final. Open the video editor to go back to an older one." };
  let runId: string | null;
  try {
    runId = await startRun(v.projectId, "FINAL", userId);
  } catch (e) {
    return { ok: false, error: msg(e) };
  }
  if (!runId) return { ok: false, error: "Another run is going on this video. Try again when it finishes." };
  // Keep an earlier adopted video's files until the new one lands.
  await prisma.blogVideo.upsert({
    where: { blogPostId: post.id },
    create: { blogPostId: post.id, clientAccountId: post.clientAccountId, status: "RENDERING", template: QA_TEMPLATE, photoIds: [], title: post.title, pendingRunId: runId, requestedById: userId },
    update: { pendingRunId: runId, error: null },
  });
  return { ok: true, rendering: true };
}

const WENT_LIVE = "The post went to WordPress before the final was ready, so it wasn't added. Use Tools → Video editor for live posts.";

/**
 * Stop waiting for a FINAL: an earlier video stays READY, a row with none becomes
 * FAILED (the card shows why). Channels ticked for the new final are forgotten, so
 * the earlier video never goes out in its place.
 */
async function failPending(row: { id: string; driveFileId: string | null }, error: string) {
  await prisma.blogVideo
    .update({
      where: { id: row.id },
      data: { pendingRunId: null, status: row.driveFileId ? "READY" : "FAILED", error, autoShareChannels: [], autoShareById: null },
    })
    .catch(() => undefined);
}

/**
 * Makes this version the post's video. Returns false (nothing written) when the
 * post is on WordPress, checked again after the Drive copy so a publish that
 * landed meanwhile keeps the video it embedded.
 */
export async function adoptVersion(versionId: string): Promise<boolean> {
  const found = await versionWithPost(versionId);
  if (!found || found.post.wpPostId) return false;
  const { v, post } = found;
  let video = { id: v.driveFileId, url: `https://drive.google.com/file/d/${v.driveFileId}/view` };
  let thumbId = v.thumbDriveFileId;
  const root = await clientDriveRoot(post.clientAccountId);
  if (root) {
    const client = await prisma.clientAccount.findUnique({ where: { id: post.clientAccountId }, select: { businessName: true } });
    const name = client?.businessName ?? "Client";
    const owner = { clientAccountId: post.clientAccountId };
    const folders = await editedVideosFolders(root, owner);
    video = await uploadReplace(folders.videos, videoFileName(post.title, name, "mp4"), "video/mp4", await downloadFile(v.driveFileId, owner), owner);
    thumbId = (await uploadReplace(folders.thumbnails, videoFileName(post.title, name, "jpg", true), "image/jpeg", await downloadFile(v.thumbDriveFileId, owner), owner)).id;
  }
  const now = await prisma.blogPost.findUnique({ where: { id: post.id }, select: { wpPostId: true } });
  if (!now || now.wpPostId) return false;
  const data = {
    status: "READY",
    template: QA_TEMPLATE,
    title: post.title,
    caption: null,
    hashtags: Prisma.DbNull,
    notes: null,
    driveFileId: video.id,
    driveUrl: video.url,
    thumbDriveFileId: thumbId,
    videoVersionId: v.id,
    pendingRunId: null,
    // A stale upload from a failed publish must never be embedded.
    wpMediaId: null,
    wpUrl: null,
    posterWpUrl: null,
    error: null,
    tokenHash: null,
    finishedAt: new Date(),
    // A new video is a new upload: the card offers Upload to YouTube again.
    youtubeStatus: null,
    youtubeVideoId: null,
    youtubeUrl: null,
    youtubePrivacy: null,
    youtubeError: null,
    youtubeClaimedAt: null,
    youtubeUploadedAt: null,
    youtubeUploadedById: null,
  };
  // Same for the Reels: a new video can be shared again.
  await prisma.blogVideoShare.deleteMany({ where: { blogVideo: { blogPostId: post.id } } });
  await prisma.blogVideo.upsert({
    where: { blogPostId: post.id },
    create: { blogPostId: post.id, clientAccountId: post.clientAccountId, photoIds: [], ...data },
    update: data,
  });
  return true;
}

/** Called when a version registers: adopts it if a post was waiting for this FINAL run. */
export async function adoptIfPending(runId: string, versionId: string): Promise<void> {
  const waiting = await prisma.blogVideo
    .findFirst({ where: { pendingRunId: runId }, select: { id: true, driveFileId: true, blogPostId: true } })
    .catch(() => null);
  if (!waiting) return;
  try {
    if (!(await adoptVersion(versionId))) return void (await failPending(waiting, WENT_LIVE));
    // Post to the channels ticked in the Post video dialog (imported late: video-posts imports this file).
    const { runRememberedVideoPosts } = await import("@/lib/blog/video-posts");
    void runRememberedVideoPosts(waiting.blogPostId).catch((e) => console.error("[blog-qa-video] posting the final failed:", msg(e)));
  } catch (e) {
    console.error("[blog-qa-video] adopting the final failed:", e);
    await failPending(waiting, `Couldn't save the final as the post's video: ${msg(e)}`);
  }
}

/**
 * Settles a FINAL the post is waiting for (card / editor load): a failed run stops
 * the wait; a finished one whose adoption never ran (server restart mid-copy) is
 * adopted now.
 */
export async function settlePendingFinal(postId: string): Promise<void> {
  const row = await prisma.blogVideo.findUnique({ where: { blogPostId: postId }, select: { id: true, pendingRunId: true, driveFileId: true } });
  if (!row?.pendingRunId) return;
  const run = await prisma.videoRun.findUnique({ where: { id: row.pendingRunId }, select: { status: true } });
  if (run?.status === "RUNNING") return;
  if (!run || run.status === "FAILED") return failPending(row, "The final render failed. Try Use this version again.");
  const version = await prisma.videoVersion.findFirst({ where: { runId: row.pendingRunId, kind: "FINAL" }, select: { id: true } });
  if (!version) return failPending(row, "The final render finished without a video. Try Use this version again.");
  await adoptIfPending(row.pendingRunId, version.id);
}
