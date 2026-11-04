"use server";

import { revalidatePath } from "next/cache";
import type { BlogPostStatus, SocialChannel } from "@prisma/client";
import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { magnetQuery, isMagnetConfigured } from "@/lib/magnet/db";
import {
  getOrCreateBlogConfig,
  buildBlogConfigPatch,
  getBlogWpCreds,
  BlogConfigError,
  type BlogConfigInput,
} from "@/lib/blog/config";
import { publishBlogTargets, type PublishTargets } from "@/lib/blog/publish";
import { wpTestConnection, wpListCategories } from "@/lib/wordpress/client";
import { runBlogSkillFor, sidecarMessage } from "@/lib/blog/run";
import { notifyClientOfShare } from "@/lib/blog/notify";
import { defaultLocalAreas } from "@/lib/blog/local";
import { parseMedia, previewBlogHtml } from "@/lib/blog/media";
import { renderDesignedPost, designFromBrandColors } from "@/lib/blog/template/post";
import { buildPalette, DEFAULT_DESIGN, parseDesign, type BlogDesign, type Palette } from "@/lib/blog/template/brand";
import { detectSiteBrand } from "@/lib/blog/template/detect";
import { siteSetupCss } from "@/lib/blog/template/site-css";
import { isYoutubeConfigured, listChannelVideos } from "@/lib/youtube/channel";
import { BLOG_AUTOMATION_KEY, BLOG_LIMITS, CHANNEL_LIMITS } from "@/lib/blog/constants";
import { markSocialPosted, unmarkSocialPosted } from "@/lib/blog/mark-posted";

type ActionResult = { ok: true } | { ok: false; error: string };
const CONTENT_PATH = "/tools/content";
// House copy rule: no em/en dashes in anything we publish.
const clean = (s: string) => s.replace(/\s*[–—]\s*/g, ", ").trim();
const fail = (e: unknown): ActionResult => ({ ok: false, error: e instanceof Error ? e.message : String(e) });

/** Blog settings hold the client's WordPress login: admins + managers only (members run posts, not settings). */
async function requireSettingsAccess() {
  const s = await requireAdminOrManager();
  if (s.role !== "ADMIN" && s.role !== "MANAGER") throw new Error("Only admins and managers can change Blog settings");
  return s;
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
    await getOrCreateBlogConfig(clientAccountId);
    await prisma.blogAutomationConfig.update({ where: { clientAccountId }, data: buildBlogConfigPatch(input) });
    return { ok: true };
  } catch (e) {
    if (e instanceof BlogConfigError) return { ok: false, error: e.message };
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
  const topic = clean(input.topic);
  if (!topic) return { ok: false, error: "Enter a topic" };
  const agg = await prisma.blogTopic.aggregate({ where: { clientAccountId, status: "QUEUED" }, _max: { position: true } });
  await prisma.blogTopic.create({
    data: {
      clientAccountId,
      topic,
      keyword: input.keyword?.trim() || null,
      notes: input.notes?.trim() || null,
      position: (agg._max.position ?? 0) + 1,
      createdById: userId,
    },
  });
  return { ok: true };
}

export async function moveBlogTopic(topicId: string, direction: "up" | "down"): Promise<ActionResult> {
  await requireAdminOrManager();
  const t = await prisma.blogTopic.findUnique({ where: { id: topicId } });
  if (!t) return { ok: false, error: "Topic not found" };
  const neighbor = await prisma.blogTopic.findFirst({
    where: {
      clientAccountId: t.clientAccountId,
      status: "QUEUED",
      position: direction === "up" ? { lt: t.position } : { gt: t.position },
    },
    orderBy: { position: direction === "up" ? "desc" : "asc" },
  });
  if (!neighbor) return { ok: true };
  await prisma.$transaction([
    prisma.blogTopic.update({ where: { id: t.id }, data: { position: neighbor.position } }),
    prisma.blogTopic.update({ where: { id: neighbor.id }, data: { position: t.position } }),
  ]);
  return { ok: true };
}

/** Remove a topic that hasn't been written yet (queued or Tier 2 idea). Used topics stay. */
export async function deleteBlogTopic(topicId: string): Promise<ActionResult> {
  await requireAdminOrManager();
  const { count } = await prisma.blogTopic.deleteMany({ where: { id: topicId, status: { in: ["QUEUED", "PARKED"] } } });
  if (count === 0) return { ok: false, error: "This topic is already being written, so it can't be removed" };
  revalidatePath(CONTENT_PATH);
  return { ok: true };
}

/** Tools → Content table rows, newest first. */
export async function listBlogPosts(filter: { clientAccountId?: string; status?: BlogPostStatus } = {}) {
  await requireAdminOrManager();
  return prisma.blogPost.findMany({
    where: {
      ...(filter.clientAccountId ? { clientAccountId: filter.clientAccountId } : {}),
      ...(filter.status ? { status: filter.status } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 300,
    select: {
      id: true,
      clientAccountId: true,
      title: true,
      topic: true,
      topicSource: true,
      kind: true,
      localArea: true,
      keyword: true,
      imageSource: true,
      imageDriveFileId: true,
      status: true,
      warning: true,
      error: true,
      wpUrl: true,
      autoPublished: true,
      manual: true,
      createdAt: true,
      publishedAt: true,
      clientAccount: { select: { businessName: true } },
      socialPosts: { select: { id: true, channel: true, status: true } },
    },
  });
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
    select: { wpSiteUrl: true, wpUsername: true, wpAppPasswordEnc: true },
  });
  const designed = await renderDesignedPost(post, "preview").catch(() => null);
  return {
    ...post,
    previewHtml: designed?.html ?? previewBlogHtml(post),
    designed: !!designed,
    designWarning: designed?.warning ?? null,
    mediaCount: parseMedia(post.media).length,
    wordpressConfigured: !!config && !!getBlogWpCreds(config),
  };
}

export async function updateBlogDraft(
  id: string,
  patch: { title?: string; metaDescription?: string; social?: Partial<Record<SocialChannel, string>> }
): Promise<ActionResult> {
  await requireAdminOrManager();
  const post = await prisma.blogPost.findUnique({
    where: { id },
    include: { socialPosts: { select: { id: true, channel: true, status: true } } },
  });
  if (!post) return { ok: false, error: "Post not found" };
  if (post.status === "PUBLISHING" || post.status === "REJECTED") return { ok: false, error: "This post can't be edited right now" };
  // Title / meta are editable until the post is on WordPress; each social text until that channel is posted.
  if ((patch.title !== undefined || patch.metaDescription !== undefined) && post.wpPostId)
    return { ok: false, error: "The blog is already on WordPress, edit it there" };

  const data: { title?: string; metaDescription?: string } = {};
  if (patch.title !== undefined) {
    const t = clean(patch.title);
    if (!t || t.length > BLOG_LIMITS.titleMax) return { ok: false, error: `Title must be 1-${BLOG_LIMITS.titleMax} characters` };
    data.title = t;
  }
  if (patch.metaDescription !== undefined) {
    const m = clean(patch.metaDescription);
    if (m.length < BLOG_LIMITS.metaMin || m.length > BLOG_LIMITS.metaMax)
      return { ok: false, error: `Meta description must be ${BLOG_LIMITS.metaMin}-${BLOG_LIMITS.metaMax} characters` };
    data.metaDescription = m;
  }
  const socialUpdates: { id: string; text: string }[] = [];
  for (const [ch, raw] of Object.entries(patch.social ?? {}) as [SocialChannel, string][]) {
    const row = post.socialPosts.find((s) => s.channel === ch);
    if (!row) continue;
    if (row.status === "PUBLISHED") return { ok: false, error: `${ch} is already posted` };
    const text = clean(raw);
    if (!text) return { ok: false, error: `${ch} text can't be empty` };
    if (text.length > CHANNEL_LIMITS[ch]) return { ok: false, error: `${ch} text must be at most ${CHANNEL_LIMITS[ch]} characters` };
    socialUpdates.push({ id: row.id, text });
  }
  if (Object.keys(data).length) await prisma.blogPost.update({ where: { id }, data });
  for (const s of socialUpdates) await prisma.socialPost.update({ where: { id: s.id }, data: { text: s.text } });
  revalidatePath(CONTENT_PATH);
  return { ok: true };
}

/** "Publish now" / per-item "Post now": publish to exactly the chosen targets. */
export async function publishBlogPostTo(id: string, targets: PublishTargets) {
  const { userId } = await requireAdminOrManager();
  if (!targets.wordpress && targets.channels.length === 0)
    return { ok: false as const, error: "Choose at least one place to publish" };
  const r = await publishBlogTargets(id, targets, { userId });
  revalidatePath(CONTENT_PATH);
  return r;
}

export async function rejectBlogPost(id: string, note: string): Promise<ActionResult> {
  const { userId } = await requireAdminOrManager();
  const post = await prisma.blogPost.findUnique({
    where: { id },
    select: { id: true, status: true, topicId: true, wpPostId: true, socialPosts: { select: { status: true } } },
  });
  if (!post) return { ok: false, error: "Post not found" };
  const live = !!post.wpPostId || post.socialPosts.some((s) => s.status === "PUBLISHED");
  if (live || post.status === "PUBLISHING" || post.status === "REJECTED")
    return { ok: false, error: "Only posts that haven't been published anywhere can be rejected" };
  await prisma.blogPost.update({ where: { id }, data: { status: "REJECTED", note: note.trim() || null, approvedById: userId } });
  if (post.topicId) await prisma.blogTopic.update({ where: { id: post.topicId }, data: { status: "QUEUED" } });
  revalidatePath(CONTENT_PATH);
  return { ok: true };
}

/**
 * Tools → Content "Create post": write a draft for one client right now. Sets a
 * short-lived manual flag (server-side, so only MagnetOS can let a run skip the
 * schedule), optionally puts the typed topic at the top of the queue, then runs
 * the automation's skill for that client and waits (2-5 min). The draft never
 * auto-publishes and doesn't move the client's schedule.
 */
export async function createBlogPostNow(
  clientAccountId: string,
  topic?: { topic?: string; keyword?: string; kind?: "AUTHORITY" | "LOCAL"; area?: string }
): Promise<{ ok: boolean; message: string; blogPostId?: string }> {
  const { userId } = await requireAdminOrManager();
  const client = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { businessName: true, aiContext: true, status: true, website: true },
  });
  if (!client) return { ok: false, message: "Client not found" };
  if (client.status !== "ACTIVE") return { ok: false, message: "This client is cancelled" };
  if (!client.aiContext?.trim()) return { ok: false, message: "This client has no AI Context to write from" };
  if (!client.website?.trim()) return { ok: false, message: "Add the client's website on the Clients page first" };

  const config = await getOrCreateBlogConfig(clientAccountId);
  const local = topic?.kind === "LOCAL";
  const t = local ? "" : clean(topic?.topic ?? "");
  // Topics approved first: with nothing queued the run could only research and
  // stop, so say what to do instead of waiting minutes for no draft.
  if (!local && !t && config.approveTopicsFirst) {
    const [queued, pending] = await Promise.all([
      prisma.blogTopic.count({ where: { clientAccountId, status: "QUEUED" } }),
      prisma.blogKeywordResearch.count({ where: { clientAccountId, status: "PENDING_APPROVAL" } }),
    ]);
    if (!queued)
      return {
        ok: false,
        message: pending
          ? "A keyword list is waiting for approval on the Keywords tab. Approve it, then Create post again, or type a topic."
          : "This client approves topics before writing and nothing is queued. Use Research keywords on the Keywords tab and approve the list, or type a topic.",
      };
  }
  if (t) {
    const agg = await prisma.blogTopic.aggregate({ where: { clientAccountId, status: "QUEUED" }, _min: { position: true } });
    await prisma.blogTopic.create({
      data: {
        clientAccountId,
        topic: t,
        keyword: topic?.keyword?.trim() || null,
        notes: null,
        position: (agg._min.position ?? 1) - 1,
        createdById: userId,
      },
    });
  }
  await prisma.blogAutomationConfig.update({
    where: { id: config.id },
    // LOCAL: manualSeedTopic carries the picked area (empty = MagnetOS picks one).
    data: local
      ? { manualRequestedAt: new Date(), manualMode: "LOCAL", manualSeedTopic: clean(topic?.area ?? "") || null }
      : { manualRequestedAt: new Date(), manualMode: "WRITE" },
  });

  try {
    const r = await runBlogSkillFor(clientAccountId, client.businessName);
    revalidatePath(CONTENT_PATH);
    // Success = a draft was actually stored. A run can "complete" while the agent
    // explains it couldn't do the job (e.g. the blog_* tools weren't available).
    const created = await prisma.blogPost.findFirst({
      where: { clientAccountId, manual: true, createdAt: { gte: r.startedAt } },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
    if (created) return { ok: true, message: r.summary, blogPostId: created.id };
    return { ok: false, message: sidecarMessage(r.summary, "No draft was saved.") };
  } finally {
    // blog_submit clears it on success; clear it here too if the run died first.
    await prisma.blogAutomationConfig.update({
      where: { id: config.id },
      data: { manualRequestedAt: null, manualMode: null, ...(local ? { manualSeedTopic: null } : {}) },
    });
  }
}

/**
 * Tools → Content client list: every ACTIVE client (magnet `client_status IS
 * DISTINCT FROM false`, hub-active fallback when magnet is unconfigured — same
 * rule as GBP / LSA), plus clients that already have blog posts. `scheduled`
 * = enrolled + enabled in the Blog & Social automation (gets posts on its own).
 */
export async function listBlogClients(): Promise<{ id: string; businessName: string; scheduled: boolean }[]> {
  await requireAdminOrManager();
  const [clients, enrolled, withPosts] = await Promise.all([
    prisma.clientAccount.findMany({
      where: { status: "ACTIVE" },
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
