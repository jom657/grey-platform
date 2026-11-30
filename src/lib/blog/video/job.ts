// Blog video jobs: one short 9:16 video per blog post, made by the client-video-pack
// skill on the sidecar. MagnetOS creates the job (scoped token, allowed photos),
// runs the skill in the background, serves the photos and takes the upload
// (src/app/api/blog/video-jobs/), delivers to the client's Drive, and embeds the
// video when the post is published (publish.ts). Team-only.
import { createHash, randomBytes } from "crypto";
import { Prisma, type BlogVideo } from "@prisma/client";
import prisma from "@/lib/prisma";
import { publicAppUrl } from "@/lib/app-url";
import { blogPhotos } from "@/lib/blog/context";
import { readServiceList } from "@/lib/clients/service-list";
import { normalizeHex } from "@/lib/blog/color";
import { buildVideoPrompt, suggestTemplate, VIDEO_TEMPLATES, type VideoTemplate } from "@/lib/blog/video/prompt";
import { lintVideoMeta, videoFileName, type VideoMeta } from "@/lib/blog/video/lint";
import { clientDriveRoot, editedVideosFolders, uploadReplace } from "@/lib/blog/video/drive";

export const VIDEO_SKILL = "client-video-pack";
export const MIN_PHOTOS = 3;
export const MAX_JOB_PHOTOS = 20;
const TOKEN_TTL_MS = 3 * 60 * 60 * 1000;
/**
 * A job rendering longer than this (since the sidecar's `dequeued` frame) is treated as
 * failed (the server restarted, or the run died). A job still queued behind another
 * video is only stale once its link would have expired (TOKEN_TTL_MS since creation).
 */
export const STALE_MS = 45 * 60 * 1000;
export const MAX_VIDEO_BYTES = 150 * 1024 * 1024;

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

export class VideoJobError extends Error {}

export function isStale(
  v: Pick<BlogVideo, "status" | "startedAt"> & { renderStartedAt?: Date | null },
  now = new Date()
): boolean {
  if (v.status !== "RENDERING") return false;
  if (v.renderStartedAt) return now.getTime() - new Date(v.renderStartedAt).getTime() > STALE_MS;
  return now.getTime() - new Date(v.startedAt).getTime() > TOKEN_TTL_MS;
}

/** The sidecar started this job's render (after any queue wait): start the clocks over. */
export async function markRenderStarted(jobId: string) {
  const now = new Date();
  await prisma.blogVideo.update({
    where: { id: jobId },
    data: { renderStartedAt: now, tokenExpiresAt: new Date(now.getTime() + TOKEN_TTL_MS) },
  });
}

/** The public MagnetOS URL the sidecar uses to reach the job routes. */
function appUrl(): string {
  try {
    return publicAppUrl();
  } catch (e) {
    throw new VideoJobError(msg(e));
  }
}

/**
 * Start (or restart) the video for a post. Refuses while one is rendering, once
 * the post is on WordPress, or with too few photos. Returns at once; the render
 * runs in the background (10-20 min).
 */
export async function startBlogVideo(postId: string, opts: { userId: string; template?: VideoTemplate | null }) {
  const post = await prisma.blogPost.findUnique({
    where: { id: postId },
    select: {
      id: true,
      clientAccountId: true,
      title: true,
      keyword: true,
      html: true,
      topicId: true,
      wpPostId: true,
      status: true,
      video: true,
      clientAccount: {
        select: {
          businessName: true,
          website: true,
          phone: true,
          brain: true,
          aiContext: true,
          serviceArea: true,
          project: { select: { overview: { select: { brandColors: true } } } },
        },
      },
    },
  });
  if (!post) throw new VideoJobError("Post not found");
  if (post.status === "REJECTED") throw new VideoJobError("This post was rejected");
  if (post.wpPostId) throw new VideoJobError("This post is already on WordPress. Videos are added before publishing.");
  if (post.video && post.video.status === "RENDERING" && !isStale(post.video))
    throw new VideoJobError("A video is already being made for this post");
  if (opts.template && !VIDEO_TEMPLATES.includes(opts.template)) throw new VideoJobError("Unknown template");

  const url = appUrl();
  const photoCfg = await prisma.photoAutomationConfig.findUnique({ where: { clientAccountId: post.clientAccountId } });
  const photos = (await blogPhotos(post.clientAccountId, photoCfg)).slice(0, MAX_JOB_PHOTOS);
  if (photos.length < MIN_PHOTOS)
    throw new VideoJobError(
      `Only ${photos.length} photo(s) found for this client. A video needs at least ${MIN_PHOTOS} real photos in the client's Drive (Photo settings folder).`
    );
  if (!(await clientDriveRoot(post.clientAccountId)))
    throw new VideoJobError("This client has no Drive folder (project Drive folder or Client Drive link), so the video can't be delivered.");

  const topic = post.topicId ? await prisma.blogTopic.findUnique({ where: { id: post.topicId }, select: { angle: true } }) : null;
  const template = opts.template ?? suggestTemplate(topic?.angle);
  const token = randomBytes(24).toString("hex");
  const data = {
    clientAccountId: post.clientAccountId,
    status: "RENDERING",
    template,
    tokenHash: hashToken(token),
    tokenExpiresAt: new Date(Date.now() + TOKEN_TTL_MS),
    photoIds: photos.map((p) => p.driveFileId),
    driveFileId: null,
    driveUrl: null,
    thumbDriveFileId: null,
    title: null,
    caption: null,
    hashtags: Prisma.DbNull,
    notes: null,
    error: null,
    wpMediaId: null,
    wpUrl: null,
    posterWpUrl: null,
    requestedById: opts.userId,
    startedAt: new Date(),
    renderStartedAt: null,
    finishedAt: null,
  };
  const job = await prisma.blogVideo.upsert({ where: { blogPostId: postId }, create: { blogPostId: postId, ...data }, update: data });

  let brandColors: string[] = [];
  try {
    const list = JSON.parse(post.clientAccount.project?.overview?.brandColors ?? "[]");
    if (Array.isArray(list)) brandColors = list.map((x) => normalizeHex(String(x))).filter((x): x is string => !!x);
  } catch {
    /* not JSON */
  }
  const prompt = buildVideoPrompt({
    jobId: job.id,
    appUrl: url,
    token,
    template,
    client: {
      name: post.clientAccount.businessName,
      website: post.clientAccount.website,
      phone: post.clientAccount.phone?.trim() || null,
      services: readServiceList(post.clientAccount),
      areas: (post.clientAccount.serviceArea ?? "").split(/[\n;|]+/).map((s) => s.trim()).filter(Boolean),
      brandColors,
    },
    post: { title: post.title, keyword: post.keyword, angle: topic?.angle ?? null, html: post.html },
    photos,
  });
  void runVideoJob(job.id, post.clientAccountId, prompt);
  return { jobId: job.id, template };
}

/** Runs the skill on the sidecar; a run that ends without an upload marks the job failed. */
async function runVideoJob(jobId: string, clientAccountId: string, prompt: string) {
  let outcome: string;
  try {
    const { executeClaudeCodeSkillPrompt } = await import("@/lib/blog/video/run");
    outcome = await executeClaudeCodeSkillPrompt(jobId, clientAccountId, prompt);
  } catch (e) {
    outcome = `ERROR: ${msg(e)}`;
  }
  // The upload (if any) already set READY; only a job still rendering can fail here.
  await prisma.blogVideo.updateMany({
    where: { id: jobId, status: "RENDERING" },
    data: {
      status: "FAILED",
      error: /^OK\b/.test(outcome) ? "The agent finished without uploading a video" : outcome.replace(/^ERROR:\s*/, "").slice(0, 2000),
      tokenHash: null,
      finishedAt: new Date(),
    },
  });
}

/** The job behind a job-scoped URL, or null when the token is wrong, expired or used. */
export async function jobForToken(jobId: string, token: string | null): Promise<BlogVideo | null> {
  if (!token) return null;
  const job = await prisma.blogVideo.findUnique({ where: { id: jobId } });
  if (!job || job.status !== "RENDERING" || !job.tokenHash || !job.tokenExpiresAt) return null;
  if (job.tokenExpiresAt.getTime() < Date.now() || job.tokenHash !== hashToken(token)) return null;
  return job;
}

/** The upload: lint the caption, deliver to Drive (stable names), mark READY. */
export async function deliverBlogVideo(
  job: BlogVideo,
  files: { video: Buffer; thumbnail: Buffer },
  meta: VideoMeta
): Promise<{ ok: true; driveUrl: string } | { ok: false; problems: string[] }> {
  const problems = lintVideoMeta(meta);
  if (files.video.length < 10_000) problems.push("video file is empty or too small");
  if (files.video.length > MAX_VIDEO_BYTES) problems.push(`video is over ${MAX_VIDEO_BYTES / 1024 / 1024} MB: re-encode with -crf 24`);
  if (files.thumbnail.length < 1_000) problems.push("thumbnail is missing");
  if (problems.length) return { ok: false, problems };

  const client = await prisma.clientAccount.findUnique({ where: { id: job.clientAccountId }, select: { businessName: true } });
  const root = await clientDriveRoot(job.clientAccountId);
  if (!client || !root) return { ok: false, problems: ["the client has no Drive folder"] };
  const owner = { clientAccountId: job.clientAccountId };
  const folders = await editedVideosFolders(root, owner);
  const video = await uploadReplace(folders.videos, videoFileName(meta.title, client.businessName, "mp4"), "video/mp4", files.video, owner);
  const thumb = await uploadReplace(
    folders.thumbnails,
    videoFileName(meta.title, client.businessName, "jpg", true),
    "image/jpeg",
    files.thumbnail,
    owner
  );
  await prisma.blogVideo.update({
    where: { id: job.id },
    data: {
      status: "READY",
      driveFileId: video.id,
      driveUrl: video.url,
      thumbDriveFileId: thumb.id,
      title: meta.title,
      caption: meta.caption,
      hashtags: meta.hashtags,
      template: meta.template ?? job.template,
      notes: [meta.notes, meta.sources ? `Sources:\n${meta.sources}` : null].filter(Boolean).join("\n\n") || null,
      error: null,
      tokenHash: null, // one upload per job
      finishedAt: new Date(),
    },
  });
  return { ok: true, driveUrl: video.url };
}
