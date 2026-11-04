import { Prisma, type SocialChannel } from "@prisma/client";
import prisma from "@/lib/prisma";
import { buildBlogContext } from "@/lib/blog/context";
import { validateDraft, sanitizeBlogHtml, BlogSubmitError, type SubmitDraft } from "@/lib/blog/validate";
import { validateMedia, type MediaInput, type MediaItem } from "@/lib/blog/media";
import { validateDoc, docToSemanticHtml, type ResolvedDoc } from "@/lib/blog/doc";
import { normalizeHex } from "@/lib/blog/color";
import { advanceDue, getOrCreateBlogConfig, getBlogWpCreds } from "@/lib/blog/config";
import { getConnector } from "@/lib/blog/channels";
import { publishBlogPostEverywhere } from "@/lib/blog/publish";
import { wpSlugTaken } from "@/lib/wordpress/client";
import { generateImage } from "@/lib/agents/image-gen";
import { uploadGeneratedImageToDrive } from "@/lib/agents/image-gen/drive-storage";
import { mentionsArea, validateLocalFacts, localFactsNote, normKeyword, type LocalFact } from "@/lib/blog/local";

export type BlogSubmitInput = SubmitDraft & {
  clientAccountId: string;
  topicId?: string | null;
  image: { driveFileId: string } | { generate: string } | null;
  /** In-body media, placed with { type: "media", n } blocks (or legacy <p>[media:N]</p> markers). N = position in this list, from 1. */
  media?: MediaInput[] | null;
  /** The post as the agency blog template config (src/lib/blog/doc.ts). Replaces `html`. */
  doc?: unknown;
  /** LOCAL posts: the local facts the post rests on (src/lib/blog/local.ts). */
  localFacts?: unknown;
};

export const TWO_IMAGES_PROBLEM = "Add a featured image (image) and at least one photo or graphic in the body (media)";

/** Section headings: the doc's section blocks, or a legacy post's <h2>s. */
function sectionHeadings(doc: ResolvedDoc | null, html: string): string[] {
  if (doc) return doc.blocks.flatMap((b) => (b.type === "section" ? [b.heading] : []));
  return [...html.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/g)].map((m) => m[1].replace(/<[^>]+>/g, " "));
}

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

/** Brand color for graphics: the first color on the project's Overview (brandColors JSON). */
async function brandHexFor(clientAccountId: string): Promise<{ projectId: string | null; hex: string | null }> {
  const c = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { project: { select: { id: true, overview: { select: { brandColors: true } } } } },
  });
  let hex: string | null = null;
  try {
    const list = JSON.parse(c?.project?.overview?.brandColors ?? "[]");
    if (Array.isArray(list)) hex = list.map((x) => normalizeHex(String(x))).find(Boolean) ?? null;
  } catch {
    /* not JSON: no brand color */
  }
  return { projectId: c?.project?.id ?? null, hex };
}

/** Renders each graphic to a JPEG in the project's AI-images folder. Failed graphics are dropped (marker removed at render). */
async function renderGraphics(
  clientAccountId: string,
  items: MediaItem[],
  slug: string,
  businessName: string
): Promise<{ items: MediaItem[]; warnings: string[] }> {
  if (!items.some((m) => m.kind === "graphic")) return { items, warnings: [] };
  const warnings: string[] = [];
  const brand = await brandHexFor(clientAccountId);
  const { renderGraphic } = await import("@/lib/blog/graphics");
  const out: MediaItem[] = [];
  for (const m of items) {
    if (m.kind !== "graphic") {
      out.push(m);
      continue;
    }
    try {
      if (!brand.projectId) throw new Error("no project linked to this client");
      const bytes = await renderGraphic(m.spec, { brandHex: brand.hex, businessName });
      const up = await uploadGeneratedImageToDrive({
        projectId: brand.projectId,
        bytes,
        mimeType: "image/jpeg",
        filename: `${slug}-graphic-${m.n}.jpg`,
      });
      out.push({ ...m, driveFileId: up.fileId });
    } catch (e) {
      warnings.push(`Graphic "${m.spec.title}" left out (${msg(e)})`);
    }
  }
  return { items: out, warnings };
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
  const local = ctx.postKind === "LOCAL" ? ctx.local : null;
  // The plan is rebuilt here from live data (photos, reviews, GSC). If it no longer
  // gives a local post, say so plainly instead of a confusing mode error.
  if (!local && Array.isArray(input.localFacts) && input.localFacts.length)
    throw new BlogSubmitError(
      "The local plan changed since blog_run_context (its local data moved). Don't resubmit this draft: call blog_run_context again and write what it returns."
    );
  if (ctx.mode !== "WRITE" || (!ctx.topic && !local))
    throw new BlogSubmitError("This run is keyword research: call blog_research_submit, not blog_submit");
  const queued = ctx.topic;
  if (local && input.topicId) throw new BlogSubmitError("A LOCAL post has no topicId: leave it out");
  if (queued && input.topicId && queued.id !== input.topicId)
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
  // Draft + doc + media problems are reported together so the agent fixes them in one retry.
  const problems: string[] = [];
  // Template post: the writer filled the wp-blog-template config. Its plain semantic
  // version becomes `html` (word counts, media markers, downloads).
  let doc: ResolvedDoc | null = null;
  let html = input.html ?? "";
  if (input.doc !== undefined && input.doc !== null) {
    const d = validateDoc(input.doc, {
      domain: ctx.domain!,
      sitePages: ctx.sitePages,
      recentPosts: ctx.recentPosts,
      reviews: ctx.reviews,
    });
    problems.push(...d.problems.map((x) => `doc: ${x}`));
    doc = d.doc;
    if (doc) html = docToSemanticHtml(doc);
  } else if (!input.html) problems.push("send the post as `doc` (the blog template config)");
  let v: ReturnType<typeof validateDraft> | null = null;
  try {
    v = validateDraft({ ...input, html }, { domain: ctx.domain!, channels, knownPaths, bodyChecks: !doc });
  } catch (e) {
    if (!(e instanceof BlogSubmitError)) throw e;
    problems.push(e.message);
  }
  const photoIds = new Set(ctx.photos.map((p) => p.driveFileId));
  const mediaCheck = validateMedia(sanitizeBlogHtml(html), input.media, {
    photoIds,
    videoIds: new Set(ctx.videos.map((x) => x.youtubeId)),
  });
  problems.push(...mediaCheck.problems);
  const photoId = input.image && "driveFileId" in input.image ? input.image.driveFileId : null;
  if (photoId && !photoIds.has(photoId))
    problems.push("image.driveFileId is not one of this client's photos (use one from blog_run_context, or { generate })");
  // Two images per post: checks what was sent; a failed render later only warns.
  if (!input.image || !mediaCheck.items.some((m) => m.kind === "photo" || m.kind === "graphic")) problems.push(TWO_IMAGES_PROBLEM);
  let localFacts: LocalFact[] = [];
  if (local) {
    const lf = validateLocalFacts(input.localFacts, { facts: local.facts, requireDataFact: local.requireDataFact });
    problems.push(...lf.problems);
    localFacts = lf.facts;
    if (!mentionsArea(input.title ?? "", local.area)) problems.push(`the area name must be in the title ("${local.area}")`);
    if (!sectionHeadings(doc, html).some((h) => mentionsArea(h, local.area)))
      problems.push(`the area name ("${local.area}") must be in at least one section heading`);
    if (!local.reusedPair && input.keyword) {
      const kw = normKeyword(input.keyword);
      const existing = await prisma.blogPost.findMany({
        where: { clientAccountId: input.clientAccountId, status: { not: "REJECTED" } },
        select: { keyword: true },
      });
      if (existing.some((p) => normKeyword(p.keyword) === kw))
        problems.push(`this client already has a post for the keyword "${input.keyword}": pick another angle or query`);
    }
  }
  if (problems.length || !v) throw new BlogSubmitError(problems.join("; "));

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

    // Graphics are drawn now (so the preview can show them); a failed one is
    // dropped with a warning and never blocks the post.
    const media = await renderGraphics(input.clientAccountId, mediaCheck.items, slug, ctx.clientName);
    if (media.warnings.length) warning = [warning, ...media.warnings].filter(Boolean).join("; ");

    // A channel publishes only when its connector is connected for this client;
    // otherwise it's a copy-ready Manual draft.
    const socialCreate = await Promise.all(
      channels.map(async (channel: SocialChannel) => {
        const connector = getConnector(channel);
        const live = !!connector && (await connector.isConnected(input.clientAccountId).catch(() => false));
        return { channel, text: v.social[channel]!, status: live ? ("PENDING" as const) : ("MANUAL" as const) };
      })
    );

    const row = await prisma.blogPost.create({
      data: {
        clientAccountId: input.clientAccountId,
        topicId: local ? null : queued!.id,
        topicSource: local ? "AGENT" : queued!.source,
        topic: local ? `${local.service} in ${local.area}` : queued!.topic,
        kind: local ? "LOCAL" : "AUTHORITY",
        localArea: local?.area ?? null,
        keyword: v.keyword,
        title: v.title,
        slug,
        metaDescription: v.metaDescription,
        html: v.html,
        imageSource,
        imageDriveFileId,
        imagePrompt,
        media: media.items.length ? (media.items as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
        doc: doc ? (doc as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
        warning,
        reviewNotes:
          [v.notes, local ? localFactsNote(local.area, local.service, localFacts) : null, ctx.localSkippedNote]
            .filter(Boolean)
            .join("\n\n") || null,
        manual,
        socialPosts: { create: socialCreate },
      },
    });
    blogPostId = row.id;
    if (queued && !local)
      await prisma.blogTopic.updateMany({ where: { id: queued.id, clientAccountId: input.clientAccountId }, data: { status: "USED" } });
  } catch (e) {
    await prisma.blogAutomationConfig.update({ where: { id: config.id }, data: restore });
    throw e;
  }

  // Manual and LOCAL posts are always drafts (LOCAL: the team checks the local facts).
  const auto = ctx.autoPublish && !manual && !local;
  let status = "PENDING_APPROVAL";
  if (auto) {
    const r = await publishBlogPostEverywhere(blogPostId, { auto: true });
    status = r.ok ? r.status : "PENDING_APPROVAL";
  }
  const mode = manual ? "saved as a draft" : auto ? `auto-published (${status})` : "awaiting approval";
  return { headline: `OK, "${v.title}" ${mode}${warning ? `. Warning: ${warning}` : ""}`, blogPostId, status };
}
