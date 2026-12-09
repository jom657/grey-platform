"use server";

import { featureClientWhere } from "@/lib/agencies/features";
import { clientScopeWhere, getAgencyScope } from "@/lib/agencies/scope";
import { revalidatePath } from "next/cache";
import type { SocialChannel } from "@prisma/client";
import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { magnetQuery, isMagnetConfigured } from "@/lib/magnet/db";
import {
  getOrCreateBlogConfig,
  updateBlogConfigWith,
  BLOG_TEAM_FIELDS,
  getBlogWpCreds,
  type BlogConfigInput,
} from "@/lib/blog/config";
import { contentFeatureBlock } from "@/lib/blog/content-feature";
import { publishBlogTargets, type PublishTargets } from "@/lib/blog/publish";
import { driveDeliveryOn } from "@/lib/blog/drive-delivery";
import { wpTestConnection, wpListCategories } from "@/lib/wordpress/client";
import { notifyClientOfShare } from "@/lib/blog/notify";
import { defaultLocalAreas } from "@/lib/blog/local";
import { parseMedia, previewBlogHtml } from "@/lib/blog/media";
import { renderDesignedPost, designFromBrandColors } from "@/lib/blog/template/post";
import { buildPalette, DEFAULT_DESIGN, parseDesign, type BlogDesign, type Palette } from "@/lib/blog/template/brand";
import { detectSiteBrand } from "@/lib/blog/template/detect";
import { siteSetupCss } from "@/lib/blog/template/site-css";
import { isYoutubeConfigured, listChannelVideos } from "@/lib/youtube/channel";
import { BLOG_AUTOMATION_KEY } from "@/lib/blog/constants";
import { markSocialPosted, unmarkSocialPosted } from "@/lib/blog/mark-posted";
import { addBlogTopicWith, moveBlogTopicWith, deleteBlogTopicWith } from "@/lib/blog/topic-actions";
import { updateBlogDraftWith, rejectBlogPostWith } from "@/lib/blog/post-review";

type ActionResult = { ok: true } | { ok: false; error: string };
const CONTENT_PATH = "/tools/content";
const fail = (e: unknown): ActionResult => ({ ok: false, error: e instanceof Error ? e.message : String(e) });

/** Blog settings (WordPress login, channels, design): every team role; CLIENT never. The password is never returned. */
async function requireSettingsAccess() {
  return requireAdminOrManager();
}

/** Blog settings sheet (Automations → Blog & Social → Clients). Never returns the WP password. */
export async function getBlogSettings(clientAccountId: string) {
  await requireAdminOrManager();
  const [c, topics] = await Promise.all([
    getOrCreateBlogConfig(clientAccountId),
    prisma.blogTopic.findMany({
      where: { clientAccountId, status: "QUEUED" },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      select: { id: true, topic: true, keyword: true, notes: true, position: true },
    }),
  ]);
  return {
    cadence: c.cadence,
    autoPublish: c.autoPublish,
    approveTopicsFirst: c.approveTopicsFirst,
    deliverToDrive: c.deliverToDrive,
    // A boolean only: the login itself never leaves the server.
    hasWordPress: !!(c.wpSiteUrl && c.wpUsername && c.wpAppPasswordEnc),
    channels: c.channels,
    wpSiteUrl: c.wpSiteUrl,
    wpUsername: c.wpUsername,
    hasWpPassword: !!c.wpAppPasswordEnc,
    wpCategoryId: c.wpCategoryId,
    youtubeChannel: c.youtubeChannel,
    youtubeConfigured: isYoutubeConfigured(),
    design: parseDesign(c.design),
    designFallback: await designFallbackFor(clientAccountId),
    nextDueAt: c.nextDueAt,
    topics,
    localAreas: c.localAreas ?? [],
    serviceAreas: await serviceAreasFor(clientAccountId),
  };
}

/** The default local areas: the client's service area, one "City, ST" per city (defaultLocalAreas). */
async function serviceAreasFor(clientAccountId: string): Promise<string[]> {
  const c = await prisma.clientAccount.findUnique({ where: { id: clientAccountId }, select: { serviceArea: true, address: true } });
  return defaultLocalAreas(c?.serviceArea, c?.address);
}

/** Create post → Local post: the areas the team can pick (Blog settings list, else the service area). */
export async function listBlogLocalAreas(clientAccountId: string): Promise<string[]> {
  await requireAdminOrManager();
  const config = await getOrCreateBlogConfig(clientAccountId);
  return config.localAreas?.length ? config.localAreas : serviceAreasFor(clientAccountId);
}

/** What posts use when no design is saved: the project Overview's colours, else the defaults. */
async function designFallbackFor(clientAccountId: string): Promise<BlogDesign> {
  const c = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { project: { select: { overview: { select: { brandColors: true } } } } },
  });
  return designFromBrandColors(c?.project?.overview?.brandColors) ?? DEFAULT_DESIGN;
}

/** Blog settings → Design → Detect from site: brand colours from the client's own website. */
export async function detectBlogBrand(
  clientAccountId: string
): Promise<{ ok: true; accent: string | null; dark: string | null; found: { name: string; hex: string }[] } | { ok: false; error: string }> {
  await requireSettingsAccess();
  const c = await prisma.clientAccount.findUnique({ where: { id: clientAccountId }, select: { website: true } });
  if (!c?.website) return { ok: false, error: "No website on the client record (Clients page)" };
  try {
    const r = await detectSiteBrand(c.website);
    if (!r.accent && !r.dark) return { ok: false, error: "No brand colours found on the site. Enter them by hand (the site's button and header colours)." };
    return { ok: true, ...r };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Blog settings → Design: the derived palette for the live preview (or why it fails contrast). */
export async function previewBlogPalette(
  design: BlogDesign
): Promise<{ ok: true; palette: Palette; siteCss: string } | { ok: false; error: string }> {
  await requireAdminOrManager();
  try {
    return { ok: true, palette: buildPalette(design), siteCss: siteSetupCss(design.wrapperClass) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Blog settings → YouTube channel → Check: how many videos the writer will see. */
export async function testBlogYoutube(
  channel: string
): Promise<{ ok: true; count: number; latest: string | null } | { ok: false; error: string }> {
  await requireAdminOrManager();
  if (!isYoutubeConfigured()) return { ok: false, error: "YOUTUBE_API_KEY isn't set on the server" };
  try {
    const videos = await listChannelVideos(channel, 50);
    return { ok: true, count: videos.length, latest: videos[0]?.title ?? null };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function updateBlogSettings(clientAccountId: string, input: BlogConfigInput): Promise<ActionResult> {
  await requireSettingsAccess();
  try {
    // First use pre-fills WordPress from Photo settings; the shared helper only creates an empty row.
    await getOrCreateBlogConfig(clientAccountId);
    const r = await updateBlogConfigWith(prisma, clientAccountId, input, BLOG_TEAM_FIELDS);
    if (r.ok) revalidatePath(CONTENT_PATH);
    return r;
  } catch (e) {
    return fail(e);
  }
}

/** Test typed (or saved) WordPress creds and return the site's categories for the picker. */
export async function testBlogWordPress(
  clientAccountId: string,
  draft: { url?: string; user?: string; password?: string } = {}
): Promise<{ ok: true; user: string; categories: { id: number; name: string }[] } | { ok: false; error: string }> {
  await requireSettingsAccess();
  const saved = getBlogWpCreds(await getOrCreateBlogConfig(clientAccountId));
  const creds = {
    siteUrl: draft.url?.trim().replace(/\/+$/, "") || saved?.siteUrl || "",
    username: draft.user?.trim() || saved?.username || "",
    appPassword: draft.password?.trim() || saved?.appPassword || "",
  };
  if (!creds.siteUrl || !creds.username || !creds.appPassword)
    return { ok: false, error: "Enter the site URL, username and app password" };
  if (!/^https:\/\//.test(creds.siteUrl)) return { ok: false, error: "WordPress URL must start with https://" };
  const t = await wpTestConnection(creds);
  if (!t.ok) return t;
  const categories = await wpListCategories(creds).catch(() => []);
  return { ok: true, user: t.user, categories };
}

export async function addBlogTopic(
  clientAccountId: string,
  input: { topic: string; keyword?: string; notes?: string }
): Promise<ActionResult> {
  const { userId } = await requireAdminOrManager();
  return addBlogTopicWith(prisma, clientAccountId, input, userId);
}

export async function moveBlogTopic(topicId: string, direction: "up" | "down"): Promise<ActionResult> {
  await requireAdminOrManager();
  return moveBlogTopicWith(prisma, topicId, direction);
}

/** Remove a topic that hasn't been written yet (queued or Tier 2 idea). Used topics stay. */
export async function deleteBlogTopic(topicId: string): Promise<ActionResult> {
  await requireAdminOrManager();
  const r = await deleteBlogTopicWith(prisma, topicId);
  if (r.ok) revalidatePath(CONTENT_PATH);
  return r;
}

export async function getBlogPost(id: string) {
  await requireAdminOrManager();
  const post = await prisma.blogPost.findUnique({
    where: { id },
    include: { socialPosts: { orderBy: { channel: "asc" } }, clientAccount: { select: { businessName: true } } },
  });
  if (!post) return null;
  const config = await prisma.blogAutomationConfig.findUnique({
    where: { clientAccountId: post.clientAccountId },
    select: { wpSiteUrl: true, wpUsername: true, wpAppPasswordEnc: true, deliverToDrive: true },
  });
  const designed = await renderDesignedPost(post, "preview").catch(() => null);
  return {
    ...post,
    previewHtml: designed?.html ?? previewBlogHtml(post),
    designed: !!designed,
    designWarning: designed?.warning ?? null,
    mediaCount: parseMedia(post.media).length,
    wordpressConfigured: !!config && !!getBlogWpCreds(config),
    driveDelivery: driveDeliveryOn({ deliverToDrive: config?.deliverToDrive ?? false }, !!config && !!getBlogWpCreds(config)),
  };
}

export async function updateBlogDraft(
  id: string,
  patch: { title?: string; metaDescription?: string; social?: Partial<Record<SocialChannel, string>> }
): Promise<ActionResult> {
  await requireAdminOrManager();
  const r = await updateBlogDraftWith(prisma, id, patch);
  if (r.ok) revalidatePath(CONTENT_PATH);
  return r;
}

/** "Publish now" / per-item "Post now": publish to exactly the chosen targets. */
export async function publishBlogPostTo(id: string, targets: PublishTargets) {
  const { userId } = await requireAdminOrManager();
  if (!targets.wordpress && !targets.drive && targets.channels.length === 0)
    return { ok: false as const, error: "Choose at least one place to publish" };
  const post = await prisma.blogPost.findUnique({ where: { id }, select: { clientAccountId: true } });
  if (!post) return { ok: false as const, error: "Post not found" };
  const block = await contentFeatureBlock(post.clientAccountId);
  if (block) return { ok: false as const, error: block };
  const r = await publishBlogTargets(id, targets, { userId });
  revalidatePath(CONTENT_PATH);
  return r;
}

/** Try the Drive delivery again (same access as publishing; the post is found by id, then its client is checked). */
export async function retryBlogDrive(id: string): Promise<ActionResult> {
  const { userId } = await requireAdminOrManager();
  const post = await prisma.blogPost.findUnique({ where: { id }, select: { id: true, clientAccountId: true } });
  if (!post) return { ok: false, error: "Post not found" };
  const block = await contentFeatureBlock(post.clientAccountId);
  if (block) return { ok: false, error: block };
  // "force": a retry re-delivers even when it was delivered before (files are replaced in place).
  const r = await publishBlogTargets(id, { wordpress: false, channels: [], drive: "force" }, { userId });
  revalidatePath(CONTENT_PATH);
  if (!r.ok) return { ok: false, error: r.error };
  const after = await prisma.blogPost.findUnique({ where: { id }, select: { driveError: true, driveDeliveredAt: true } });
  if (after?.driveError && !after.driveDeliveredAt) return { ok: false, error: after.driveError };
  return { ok: true };
}

export async function rejectBlogPost(id: string, note: string): Promise<ActionResult> {
  const { userId } = await requireAdminOrManager();
  const r = await rejectBlogPostWith(prisma, id, note, userId);
  if (r.ok) revalidatePath(CONTENT_PATH);
  return r;
}

/**
 * Tools → Content client list: every ACTIVE client (magnet `client_status IS
 * DISTINCT FROM false`, hub-active fallback when magnet is unconfigured — same
 * rule as GBP / LSA), plus clients that already have blog posts. `scheduled`
 * = enrolled + enabled in the Blog & Social automation (gets posts on its own).
 */
export async function listBlogClients(feature: string = "tool:content"): Promise<{ id: string; businessName: string; scheduled: boolean }[]> {
  await requireAdminOrManager();
  const agencyScope = await getAgencyScope();
  const [clients, enrolled, withPosts] = await Promise.all([
    prisma.clientAccount.findMany({
      where: { status: "ACTIVE", ...clientScopeWhere(agencyScope), ...featureClientWhere(feature) },
      select: { id: true, businessName: true, magnetClientId: true },
      orderBy: { businessName: "asc" },
    }),
    prisma.automationClient.findMany({
      where: { automation: { key: BLOG_AUTOMATION_KEY }, enabled: true },
      select: { clientAccountId: true },
    }),
    prisma.blogPost.findMany({ distinct: ["clientAccountId"], select: { clientAccountId: true } }),
  ]);
  let activeMagnet: Set<number> | null = null;
  if (isMagnetConfigured()) {
    const rows = await magnetQuery<{ id: number }>("SELECT id FROM clients WHERE client_status IS DISTINCT FROM false");
    activeMagnet = new Set(rows.map((r) => r.id));
  }
  const scheduled = new Set(enrolled.map((e) => e.clientAccountId));
  const hasPosts = new Set(withPosts.map((p) => p.clientAccountId));
  return clients
    .filter(
      (c) =>
        hasPosts.has(c.id) ||
        activeMagnet == null ||
        (c.magnetClientId != null && activeMagnet.has(c.magnetClientId))
    )
    .map((c) => ({ id: c.id, businessName: c.businessName, scheduled: scheduled.has(c.id) }));
}

/**
 * Team → "Share with client" (blog-pipeline Step 7, tag the client): the draft
 * shows up in the client's project → Content tab for Approve / Post now / Request
 * changes. Only drafts that aren't live; re-sharing after changes clears the note.
 */
export async function shareBlogPostWithClient(id: string): Promise<ActionResult> {
  await requireAdminOrManager();
  const post = await prisma.blogPost.findUnique({
    where: { id },
    select: { id: true, title: true, clientAccountId: true, wpPostId: true, status: true },
  });
  if (!post) return { ok: false, error: "Post not found" };
  if (post.wpPostId) return { ok: false, error: "This post is already on the website" };
  const portalUsers = await prisma.user.count({
    where: { clientOf: { some: { clientAccountId: post.clientAccountId } } },
  });
  if (portalUsers === 0) return { ok: false, error: "This client has no portal users yet, so there's no one to share with" };
  const r = await prisma.blogPost.updateMany({
    where: { id, status: { in: ["PENDING_APPROVAL", "CHANGES_REQUESTED"] } },
    data: {
      status: "CLIENT_REVIEW",
      sharedWithClientAt: new Date(),
      clientDecision: null,
      clientDecisionAt: null,
      clientDecidedById: null,
    },
  });
  if (r.count !== 1) return { ok: false, error: "Only drafts in team review (or with changes requested) can be shared" };
  await notifyClientOfShare(post);
  revalidatePath(CONTENT_PATH);
  return { ok: true };
}

/** Placements → Mark as posted: a manual channel the team posted by hand, with its link. */
export async function markSocialPostedAction(blogPostId: string, channel: SocialChannel, url: string): Promise<ActionResult> {
  const { userId } = await requireAdminOrManager();
  const row = await prisma.socialPost.findUnique({ where: { blogPostId_channel: { blogPostId, channel } }, select: { id: true } });
  if (!row) return { ok: false, error: "That channel isn't part of this post" };
  const r = await markSocialPosted(row.id, url, userId);
  revalidatePath(CONTENT_PATH);
  return r;
}

/** Placements → Mark as not posted: undo a link added by hand. */
export async function unmarkSocialPostedAction(blogPostId: string, channel: SocialChannel): Promise<ActionResult> {
  await requireAdminOrManager();
  const row = await prisma.socialPost.findUnique({ where: { blogPostId_channel: { blogPostId, channel } }, select: { id: true } });
  if (!row) return { ok: false, error: "That channel isn't part of this post" };
  const r = await unmarkSocialPosted(row.id);
  revalidatePath(CONTENT_PATH);
  return r;
}
