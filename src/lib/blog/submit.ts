import type { SocialChannel } from "@prisma/client";
import prisma from "@/lib/prisma";
import { buildBlogContext } from "@/lib/blog/context";
import { validateDraft, BlogSubmitError, type SubmitDraft } from "@/lib/blog/validate";
import { advanceDue, getOrCreateBlogConfig, getBlogWpCreds } from "@/lib/blog/config";
import { getConnector } from "@/lib/blog/channels";
import { publishBlogPostEverywhere } from "@/lib/blog/publish";
import { wpSlugTaken } from "@/lib/wordpress/client";
import { generateImage } from "@/lib/agents/image-gen";
import { uploadGeneratedImageToDrive } from "@/lib/agents/image-gen/drive-storage";

export type BlogSubmitInput = SubmitDraft & {
  clientAccountId: string;
  topicId?: string | null;
  image: { driveFileId: string } | { generate: string } | null;
};

const GRACE_HOURS = 12; // weekly cron + grace → a due date never slips a whole period
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function uniqueSlug(clientAccountId: string, base: string, isTaken: (s: string) => Promise<boolean>): Promise<string> {
  for (let i = 1; i <= 20; i++) {
    const slug = i === 1 ? base : `${base}-${i}`;
    const ours = await prisma.blogPost.findFirst({
      where: { clientAccountId, slug, status: { not: "REJECTED" } },
      select: { id: true },
    });
    if (!ours && !(await isTaken(slug))) return slug;
  }
  throw new BlogSubmitError(`Couldn't find a free slug for "${base}"`);
}

/** System-default image model → the project's AI-images Drive folder (anyone-with-link, so GBP can fetch it). */
async function generateFeatured(clientAccountId: string, prompt: string, slug: string): Promise<string> {
  const client = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { project: { select: { id: true } } },
  });
  if (!client?.project) throw new Error("No project linked to this client for AI images");
  const settings = await prisma.systemSettings.upsert({
    where: { id: "singleton" },
    update: {},
    create: { id: "singleton" },
    select: { defaultImageProvider: true, defaultImageModel: true },
  });
  const img = await generateImage({
    provider: settings.defaultImageProvider,
    model: settings.defaultImageModel,
    request: { prompt, aspectRatio: "16:9" },
  });
  const up = await uploadGeneratedImageToDrive({
    projectId: client.project.id,
    bytes: img.bytes,
    mimeType: img.mimeType,
    filename: `${slug}.${img.mimeType.includes("png") ? "png" : "jpg"}`,
  });
  return up.fileId;
}

/**
 * Store one run's blog post. Order: build context → validate (nothing consumed
 * yet) → claim the due period atomically (one post per client per period) →
 * slug + image → rows → auto-publish. If storing fails after the claim, the
 * due date is restored so the next run tries again.
 */
export async function submitBlogPost(input: BlogSubmitInput, now = new Date()) {
  const ctx = await buildBlogContext(input.clientAccountId, now);
  if (ctx.blocked) throw new BlogSubmitError(ctx.blocked);
  if (ctx.mode !== "WRITE" || !ctx.topic)
    throw new BlogSubmitError("This run is keyword research: call blog_research_submit, not blog_submit");
  const queued = ctx.topic;
  if (input.topicId && queued.id !== input.topicId)
    throw new BlogSubmitError("topicId doesn't match the approved topic from blog_run_context");
  const channels = ctx.channels.map((c) => c.channel);
  // Only when the site's page list was readable; otherwise any on-domain link is accepted.
  const knownPaths = (ctx.sitePages.length ? [...ctx.sitePages, ...ctx.recentPosts] : [])
    .map((p) => {
      try {
        return new URL(p.url).pathname;
      } catch {
        return null;
      }
    })
    .filter((p): p is string => !!p);
  const v = validateDraft(input, { domain: ctx.domain!, channels, knownPaths });

  const photoId = input.image && "driveFileId" in input.image ? input.image.driveFileId : null;
  if (photoId && !ctx.photos.some((p) => p.driveFileId === photoId))
    throw new BlogSubmitError("image.driveFileId is not one of this client's photos (use one from blog_run_context, or { generate })");

  // Claim once. A manual "Create post" run consumes its request flag and leaves
  // the schedule alone; a scheduled run advances nextDueAt (one post per period).
  const config = await getOrCreateBlogConfig(input.clientAccountId);
  const manual = ctx.manual;
  const claim = manual
    ? await prisma.blogAutomationConfig.updateMany({
        where: { id: config.id, manualRequestedAt: { not: null } },
        data: { manualRequestedAt: null },
      })
    : await prisma.blogAutomationConfig.updateMany({
        where: { id: config.id, OR: [{ nextDueAt: null }, { nextDueAt: { lte: now } }] },
        data: { nextDueAt: advanceDue(now, config.cadence, { graceHours: GRACE_HOURS }) },
      });
  if (claim.count !== 1) throw new BlogSubmitError("NOT_DUE: a post was already submitted for this period");
  const restore = manual ? { manualRequestedAt: config.manualRequestedAt } : { nextDueAt: config.nextDueAt };

  let blogPostId: string;
  let warning: string | null = null;
  try {
    const creds = getBlogWpCreds(config);
    const slug = await uniqueSlug(input.clientAccountId, v.slug, (s) => (creds ? wpSlugTaken(creds, s) : Promise.resolve(false)));

    let imageSource: "PHOTO" | "AI" | null = null;
    let imageDriveFileId: string | null = null;
    let imagePrompt: string | null = null;
    if (photoId) {
      imageSource = "PHOTO";
      imageDriveFileId = photoId;
    } else if (input.image && "generate" in input.image) {
      imagePrompt = input.image.generate;
      try {
        imageDriveFileId = await generateFeatured(input.clientAccountId, imagePrompt, slug);
        imageSource = "AI";
      } catch (e) {
        warning = `No featured image (AI image failed: ${msg(e)})`;
      }
    }

    const socialCreate = channels.map((channel: SocialChannel) => ({
      channel,
      text: v.social[channel]!,
      status: getConnector(channel) ? ("PENDING" as const) : ("MANUAL" as const),
    }));

    const row = await prisma.blogPost.create({
      data: {
        clientAccountId: input.clientAccountId,
        topicId: queued.id,
        topicSource: queued.source,
        topic: queued.topic,
        keyword: v.keyword,
        title: v.title,
        slug,
        metaDescription: v.metaDescription,
        html: v.html,
        imageSource,
        imageDriveFileId,
        imagePrompt,
        warning,
        reviewNotes: v.notes,
        manual,
        socialPosts: { create: socialCreate },
      },
    });
    blogPostId = row.id;
    await prisma.blogTopic.updateMany({ where: { id: queued.id, clientAccountId: input.clientAccountId }, data: { status: "USED" } });
  } catch (e) {
    await prisma.blogAutomationConfig.update({ where: { id: config.id }, data: restore });
    throw e;
  }

  // Manual posts are always drafts; the user picks where they go.
  const auto = ctx.autoPublish && !manual;
  let status = "PENDING_APPROVAL";
  if (auto) {
    const r = await publishBlogPostEverywhere(blogPostId, { auto: true });
    status = r.ok ? r.status : "PENDING_APPROVAL";
  }
  const mode = manual ? "saved as a draft" : auto ? `auto-published (${status})` : "awaiting approval";
  return { headline: `OK, "${v.title}" ${mode}${warning ? `. Warning: ${warning}` : ""}`, blogPostId, status };
}
