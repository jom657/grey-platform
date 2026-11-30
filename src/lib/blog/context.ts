import type { BlogCadence, PhotoAutomationConfig, SocialChannel } from "@prisma/client";
import prisma from "@/lib/prisma";
import { getOrCreateBlogConfig, getBlogWpCreds, isDue, isManualRequest } from "@/lib/blog/config";
import { wpListPosts, wpPublicList, wpRecentPostCards } from "@/lib/wordpress/client";
import { fetchStrikingQueries } from "@/lib/blog/topics";
import { locationNameFor } from "@/lib/blog/research/serp";
import { isMagnetConfigured } from "@/lib/magnet/db";
import { readServiceList, saveServiceList, servicesFromOnboarding } from "@/lib/clients/service-list";
import { listImagesRecursive } from "@/lib/photos/drive";
import { resolvePhotosFolder } from "@/lib/photos/context";
import { listChannelVideos, isYoutubeConfigured } from "@/lib/youtube/channel";
import { CHANNEL_LIMITS, SOCIAL_ENABLED, SYNDICATION_CHANNELS } from "@/lib/blog/constants";

/** What the writer drafts for WordPress.com / Blogger / Tumblr (posted with the title and a "Read the full article" link). */
const SYNDICATION_HINT =
  "A 150-300 word standalone summary of the post in plain paragraphs (blank line between them), written fresh rather than copied from the article, for a second blog. No hashtags, no links: the app adds the post title and a link to the full article.";
import { nextPostKind, defaultLocalAreas, type PostKind } from "@/lib/blog/local";
import { planLocalPost, type LocalPlan } from "@/lib/blog/local-context";

export const MAX_PHOTOS = 12;
export const MAX_CLIENT_PHOTOS = 20;
export const MAX_REVIEWS = 30;

/** RESEARCH = propose keywords (kw-weakness-finder); WRITE = write from an approved topic (blog-pipeline Part 1). */
export type BlogMode = "RESEARCH" | "WRITE";

export type WriteTopic = {
  id: string;
  source: "QUEUED" | "RESEARCH";
  topic: string;
  keyword: string | null;
  notes: string | null;
  angle: string | null;
  serpScore: number | null;
  currentRank: number | null;
  paa: string[];
  aiOverview: { detected: boolean; citations: string[] } | null;
};

export type ResearchInputs = {
  /**
   * true = a blog run with nothing queued (blog-pipeline Step 2): MagnetOS picks
   * the keyword from the scores and the run goes on to WRITE. false = standalone
   * "Research keywords", or a client with "Approve topics before writing" on: the
   * list waits for the team's APPROVE.
   */
  autoPick: boolean;
  seedTopic: string | null;
  location: string | null;
  gscQueries: { query: string; impressions: number; position: number }[];
  publishedKeywords: string[];
  rejectNote: string | null;
};

export type BlogContext = {
  /** "NOT_DUE" | "AWAITING_KEYWORD_APPROVAL" (stop quietly) or a setup problem. */
  blocked: string | null;
  mode: BlogMode | null;
  clientName: string;
  website: string | null;
  domain: string | null;
  /** The client's own services ("Services we perform" in the Client Brain), never our packages. */
  services: string[];
  areas: string[];
  cadence: BlogCadence;
  autoPublish: boolean;
  /** A "Create post" / "Research keywords" run: never auto-publishes, doesn't move the schedule. */
  manual: boolean;
  wordpressConfigured: boolean;
  /** The client record's phone. The only number the post may use. */
  phone: string | null;
  topic: WriteTopic | null;
  research: ResearchInputs | null;
  /** Existing posts (WordPress + our own). `image` = the featured image, for the template's Related Reading cards. */
  recentPosts: { title: string; url: string; image?: string | null }[];
  /**
   * Real 5-star Google reviews with text (WRITE mode), for the template's review cards.
   * Quote verbatim (trim with "..." only), only in the section they are genuinely about.
   */
  reviews: { id: string; name: string; text: string; date: string | null }[];
  /** Published pages (service pages, contact…) from the site's public API. Internal links must point here or to recentPosts. */
  sitePages: { title: string; url: string }[];
  /**
   * Photos for the featured image and the body. "optimized" = already vetted by
   * Photo Optimization (prefer these); "client" = the client's own photo folder,
   * NOT vetted: check it with blog_photo_preview before using it.
   */
  photos: { driveFileId: string; name: string; source: "optimized" | "client"; folder: string }[];
  /** The client's latest YouTube uploads (Blog settings → YouTube channel), for an embed. */
  videos: { youtubeId: string; title: string; publishedAt: string }[];
  channels: { channel: SocialChannel; maxChars: number; hint?: string }[];
  /** WRITE runs: AUTHORITY (keyword post from the queue) or LOCAL (one area, no topic). null in RESEARCH. */
  postKind: PostKind | null;
  /** LOCAL runs: the area, service and the local facts the post must rest on. */
  local: LocalPlan | null;
  /** Set when a LOCAL turn fell back to a keyword post (goes to the reviewer notes). */
  localSkippedNote: string | null;
};

export const LOCAL_SKIPPED_NOTE = "Local post skipped: no reviews, photos or search data mention any local area";
export const LOCAL_NO_AREA_BLOCK =
  "No local area has reviews, photos or search data that mention it yet. Pick an area in New post (or add areas in Blog settings).";

export function siteDomain(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(/^https?:\/\//.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
}

export { MANUAL_REQUEST_TTL_MS, isManualRequest } from "@/lib/blog/config";

const splitAreas = (raw: string | null | undefined) =>
  (raw ?? "")
    .split(/[\n;|]+/)
    .map((s) => s.trim())
    .filter(Boolean);

const asList = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export const TOPIC_GONE_BLOCK = "The idea you chose is no longer waiting to be written, so nothing was written.";

export const BLOG_NO_SERVICES_BLOCK =
  "No services for this client yet (not in the onboarding form or AI Context). In Tools → Content, use New post, pick the client and use Find with AI or enter them.";

/**
 * Everything one run needs, and which mode it's in. Scheduled: not due → NOT_DUE;
 * an approved topic is queued → WRITE; a keyword list awaits approval →
 * AWAITING_KEYWORD_APPROVAL; otherwise RESEARCH, which auto-picks and writes
 * unless the client has "Approve topics before writing" on. Research never
 * consumes the cadence period. Optional data (GSC, post lists, photos) comes
 * back empty instead of failing the run.
 */
export async function buildBlogContext(clientAccountId: string, now = new Date()): Promise<BlogContext> {
  const [client, config] = await Promise.all([
    prisma.clientAccount.findUnique({
      where: { id: clientAccountId },
      select: {
        businessName: true,
        website: true,
        phone: true,
        serviceArea: true,
        address: true,
        magnetClientId: true,
        brain: true,
        aiContext: true,
        project: { select: { id: true } },
      },
    }),
    getOrCreateBlogConfig(clientAccountId),
  ]);
  const base: BlogContext = {
    blocked: null,
    mode: null,
    clientName: client?.businessName ?? "",
    website: client?.website ?? null,
    domain: siteDomain(client?.website),
    services: client ? readServiceList(client) : [],
    areas: splitAreas(client?.serviceArea),
    cadence: config.cadence,
    autoPublish: config.autoPublish,
    manual: isManualRequest(config.manualRequestedAt, now),
    wordpressConfigured: !!getBlogWpCreds(config),
    phone: client?.phone?.trim() || null,
    topic: null,
    research: null,
    recentPosts: [],
    reviews: [],
    sitePages: [],
    photos: [],
    videos: [],
    channels: SOCIAL_ENABLED
      ? config.channels.map((channel) => ({
          channel,
          maxChars: CHANNEL_LIMITS[channel],
          ...(SYNDICATION_CHANNELS.includes(channel) ? { hint: SYNDICATION_HINT } : {}),
        }))
      : [],
    postKind: null,
    local: null,
    localSkippedNote: null,
  };
  const block = (reason: string): BlogContext => ({ ...base, blocked: reason });

  if (!client) return block("Client not found");
  if (!base.manual && !isDue(config.nextDueAt, now)) return block("NOT_DUE");
  // WordPress is optional: without it the post is kept in MagnetOS.
  const creds = getBlogWpCreds(config);
  if (!base.domain) return block("No website on the client record (Clients page)");
  if (base.services.length === 0) {
    // Same as Photos: clean onboarding answers are saved once; AI is never called
    // from a run (the team uses Find with AI).
    const fromForm = await servicesFromOnboarding(client.project?.id);
    if (fromForm.length) base.services = await saveServiceList(clientAccountId, fromForm, "onboarding");
  }
  if (base.services.length === 0) return block(BLOG_NO_SERVICES_BLOCK);

  const siteUrl = `https://${base.domain}`; // redirects (www, http) are followed
  // "Write this post": this run writes exactly the idea that was clicked, never another.
  const pinnedTopicId = base.manual && config.manualMode === "WRITE" ? config.manualTopicId : null;
  const [queued, lastResearch, wpPosts, ownPosts, photoCfg, sitePages, lastScheduled] = await Promise.all([
    prisma.blogTopic.findFirst({
      where: pinnedTopicId ? { id: pinnedTopicId, clientAccountId, status: "QUEUED" } : { clientAccountId, status: "QUEUED" },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      select: {
        id: true,
        source: true,
        topic: true,
        keyword: true,
        notes: true,
        angle: true,
        serpScore: true,
        currentRank: true,
        paa: true,
        aiOverview: true,
      },
    }),
    prisma.blogKeywordResearch.findFirst({
      where: { clientAccountId },
      orderBy: { createdAt: "desc" },
      select: { status: true, rejectNote: true },
    }),
    creds ? wpListPosts(creds, 50).catch(() => []) : wpPublicList(siteUrl, "posts").catch(() => []),
    prisma.blogPost.findMany({
      where: { clientAccountId, status: { not: "REJECTED" } },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: { title: true, wpUrl: true, keyword: true },
    }),
    prisma.photoAutomationConfig.findUnique({ where: { clientAccountId } }),
    wpPublicList(siteUrl, "pages").catch(() => []),
    // The kind that comes next follows the last scheduled post (manual posts don't count).
    base.manual
      ? Promise.resolve(null)
      : prisma.blogPost.findFirst({
          where: { clientAccountId, manual: false, status: { not: "REJECTED" } },
          orderBy: { createdAt: "desc" },
          select: { kind: true },
        }),
  ]);

  if (pinnedTopicId && !queued) return block(TOPIC_GONE_BLOCK);

  // LOCAL turn: decided before the queue / research logic, so it writes even with
  // nothing queued and ignores "Approve topics before writing" (the draft itself
  // is approved). No area with local data → the keyword post, with a note.
  const manualLocal = base.manual && config.manualMode === "LOCAL";
  let local: LocalPlan | null = null;
  let localSkippedNote: string | null = null;
  let localPhotos: BlogContext["photos"] | null = null;
  if (manualLocal || (!base.manual && nextPostKind(lastScheduled) === "LOCAL")) {
    localPhotos = await blogPhotos(clientAccountId, photoCfg);
    local = await planLocalPost({
      clientAccountId,
      magnetClientId: client.magnetClientId ?? null,
      services: base.services,
      areas: config.localAreas?.length ? config.localAreas : defaultLocalAreas(client.serviceArea, client.address),
      photos: localPhotos,
      forcedArea: manualLocal ? config.manualSeedTopic?.trim() || null : null,
    });
    if (!local) {
      if (manualLocal) return block(LOCAL_NO_AREA_BLOCK);
      localSkippedNote = LOCAL_SKIPPED_NOTE;
    }
  }

  // Standalone "Research keywords" → a list for approval. A blog run (scheduled
  // or Create post) writes from the queue; with nothing queued it researches and
  // auto-picks, then writes, unless the client wants topics approved first: then
  // the list waits for approval and nothing is written until it's approved.
  const standalone = base.manual && config.manualMode === "RESEARCH";
  const approveFirst = standalone || (!queued && config.approveTopicsFirst);
  let mode: BlogMode;
  if (local) mode = "WRITE";
  else if (approveFirst) {
    if (lastResearch?.status === "PENDING_APPROVAL") return block("AWAITING_KEYWORD_APPROVAL");
    mode = "RESEARCH";
  } else mode = queued ? "WRITE" : "RESEARCH";

  const seen = new Set<string>();
  const recentPosts = [
    ...wpPosts.map((p) => ({ title: p.title, url: p.url })),
    ...ownPosts.map((p) => ({ title: p.title, url: p.wpUrl ?? "" })),
  ].filter((p) => {
    const k = p.title.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  const topic: WriteTopic | null =
    mode === "WRITE" && queued && !local
      ? {
          id: queued.id,
          source: queued.source === "RESEARCH" ? "RESEARCH" : "QUEUED",
          topic: queued.topic,
          keyword: queued.keyword,
          notes: queued.notes,
          angle: queued.angle,
          serpScore: queued.serpScore,
          currentRank: queued.currentRank,
          paa: asList(queued.paa),
          aiOverview: (queued.aiOverview as WriteTopic["aiOverview"]) ?? null,
        }
      : null;

  let research: ResearchInputs | null = null;
  if (mode === "RESEARCH") {
    const gscQueries =
      client.magnetClientId && isMagnetConfigured()
        ? await fetchStrikingQueries(client.magnetClientId).catch(() => [])
        : [];
    research = {
      autoPick: !approveFirst,
      seedTopic: base.manual ? config.manualSeedTopic ?? null : null,
      location: config.location ?? locationNameFor(base.areas[0]),
      gscQueries: gscQueries.slice(0, 15),
      publishedKeywords: [...new Set(ownPosts.map((p) => p.keyword).filter(Boolean))].slice(0, 100),
      rejectNote: lastResearch?.status === "REJECTED" ? lastResearch.rejectNote ?? null : null,
    };
  }

  const [photos, videos, reviews, cards] =
    mode === "WRITE"
      ? await Promise.all([
          localPhotos ?? blogPhotos(clientAccountId, photoCfg),
          blogVideos(config.youtubeChannel),
          blogReviews(clientAccountId),
          wpRecentPostCards(siteUrl).catch(() => []),
        ])
      : [[], [], [], []];
  const imageByPath = new Map(cards.map((c) => [pathKey(c.url), c.image]));
  for (const c of cards) {
    if (!seen.has(c.title.toLowerCase()) && c.title) {
      seen.add(c.title.toLowerCase());
      recentPosts.push({ title: c.title, url: c.url });
    }
  }
  const withImages = recentPosts.map((p) => ({ ...p, image: p.url ? imageByPath.get(pathKey(p.url)) ?? null : null }));

  const postKind: PostKind | null = mode === "WRITE" ? (local ? "LOCAL" : "AUTHORITY") : null;
  // LOCAL: the area's reviews may be older than the newest ones listed; add them
  // so the post can quote them (validateDoc only accepts ids from context.reviews).
  if (local) {
    const have = new Set(reviews.map((r) => r.id));
    for (const r of local.facts.reviews) if (!have.has(r.id)) reviews.push({ ...r, date: null });
  }
  return { ...base, mode, topic, research, recentPosts: withImages, reviews, sitePages, photos, videos, postKind, local, localSkippedNote };
}

const pathKey = (url: string) => {
  try {
    return new URL(url).pathname.replace(/\/+$/, "").toLowerCase();
  } catch {
    return url;
  }
};

/** "Josephine Miller" → "Josephine M." (first name + last initial, the house rule for review cards). */
export function reviewerName(full: string): string {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return parts[0] ?? "A customer";
  return `${parts[0]} ${parts.at(-1)!.charAt(0).toUpperCase()}.`;
}

/** The latest 5-star Google reviews with real text (60+ characters), newest first. */
async function blogReviews(clientAccountId: string): Promise<BlogContext["reviews"]> {
  let rows: { reviewId: string; reviewer: string; comment: string | null; reviewCreateTime: Date | null }[] = [];
  try {
    rows = await prisma.gbpReviewRecord.findMany({
      where: { clientAccountId, starRating: 5, comment: { not: null } },
      orderBy: { reviewCreateTime: "desc" },
      take: 60,
      select: { reviewId: true, reviewer: true, comment: true, reviewCreateTime: true },
    });
  } catch {
    return []; // reviews are optional
  }
  return rows
    .map((r) => ({
      id: r.reviewId,
      name: reviewerName(r.reviewer),
      // Google appends "(Translated by Google)" blocks; keep the reviewer's own words only.
      text: (r.comment ?? "").split(/\n\n\(Translated by Google\)|\(Original\)/)[0].trim(),
      date: r.reviewCreateTime ? r.reviewCreateTime.toISOString().slice(0, 10) : null,
    }))
    .filter((r) => r.text.length >= 60)
    .slice(0, MAX_REVIEWS);
}

/**
 * Read-only: the Photo Optimization folders are owned by that automation. The
 * optimized photos come first (vetted, renamed, geotagged); then the newest
 * photos from the client's own folder (not vetted).
 */
export async function blogPhotos(clientAccountId: string, photoCfg: PhotoAutomationConfig | null): Promise<BlogContext["photos"]> {
  const optimized = photoCfg?.optimizedFolderId
    ? (await listImagesRecursive(photoCfg.optimizedFolderId, null, 0, { clientAccountId }).catch(() => []))
        .slice(0, MAX_PHOTOS)
        .map((f) => ({ driveFileId: f.id, name: f.name, source: "optimized" as const, folder: f.folderPath }))
    : [];
  const root = photoCfg
    ? await resolvePhotosFolder(clientAccountId, photoCfg).catch(() => null)
    : null;
  const own = root
    ? (await listImagesRecursive(root, photoCfg?.optimizedFolderId ?? null, 2, { clientAccountId }).catch(() => []))
        .sort((a, b) => b.createdTime.localeCompare(a.createdTime))
        .slice(0, MAX_CLIENT_PHOTOS)
        .map((f) => ({ driveFileId: f.id, name: f.name, source: "client" as const, folder: f.folderPath }))
    : [];
  const seen = new Set(optimized.map((p) => p.driveFileId));
  return [...optimized, ...own.filter((p) => !seen.has(p.driveFileId))];
}

async function blogVideos(channel: string | null): Promise<BlogContext["videos"]> {
  if (!channel || !isYoutubeConfigured()) return [];
  return listChannelVideos(channel, 50).catch(() => []);
}
