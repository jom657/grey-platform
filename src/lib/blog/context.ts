import type { BlogCadence, PhotoAutomationConfig, SocialChannel } from "@prisma/client";
import prisma from "@/lib/prisma";
import { getOrCreateBlogConfig, getBlogWpCreds, isDue } from "@/lib/blog/config";
import { wpListPosts, wpPublicList } from "@/lib/wordpress/client";
import { fetchStrikingQueries } from "@/lib/blog/topics";
import { locationNameFor } from "@/lib/blog/research/serp";
import { isMagnetConfigured } from "@/lib/magnet/db";
import { parseServices } from "@/lib/photos/config";
import { listImagesRecursive } from "@/lib/photos/drive";
import { resolvePhotosFolder } from "@/lib/photos/context";
import { listChannelVideos, isYoutubeConfigured } from "@/lib/youtube/channel";
import { CHANNEL_LIMITS, SOCIAL_ENABLED } from "@/lib/blog/constants";

export const MAX_PHOTOS = 12;
export const MAX_CLIENT_PHOTOS = 20;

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
   * "Research keywords": the list waits for the team's APPROVE.
   */
  autoPick: boolean;
  seedTopic: string | null;
  location: string | null;
  gscQueries: { query: string; impressions: number; position: number }[];
  publishedKeywords: string[];
  rejectNote: string | null;
};

export type BlogContext = {
  /** "NOT_DUE" | "AWAITING_KEYWORD_APPROVAL" (standalone research only) (stop quietly) or a setup problem. */
  blocked: string | null;
  mode: BlogMode | null;
  clientName: string;
  website: string | null;
  domain: string | null;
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
  recentPosts: { title: string; url: string }[];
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
  channels: { channel: SocialChannel; maxChars: number }[];
};

export function siteDomain(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(/^https?:\/\//.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
}

/** A manual request older than this is ignored (the run that set it must have died). */
export const MANUAL_REQUEST_TTL_MS = 60 * 60 * 1000;

export function isManualRequest(requestedAt: Date | null | undefined, now: Date): boolean {
  return !!requestedAt && now.getTime() - new Date(requestedAt).getTime() < MANUAL_REQUEST_TTL_MS;
}

const splitAreas = (raw: string | null | undefined) =>
  (raw ?? "")
    .split(/[\n;|]+/)
    .map((s) => s.trim())
    .filter(Boolean);

const asList = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/**
 * Everything one run needs, and which mode it's in. Scheduled: not due → NOT_DUE;
 * an approved topic is queued → WRITE; a keyword list awaits approval →
 * AWAITING_KEYWORD_APPROVAL; otherwise RESEARCH. Research never consumes the
 * cadence period. Optional data (GSC, post lists, photos) comes back empty
 * instead of failing the run.
 */
export async function buildBlogContext(clientAccountId: string, now = new Date()): Promise<BlogContext> {
  const [client, config] = await Promise.all([
    prisma.clientAccount.findUnique({
      where: { id: clientAccountId },
      select: { businessName: true, website: true, phone: true, services: true, serviceArea: true, magnetClientId: true },
    }),
    getOrCreateBlogConfig(clientAccountId),
  ]);
  const base: BlogContext = {
    blocked: null,
    mode: null,
    clientName: client?.businessName ?? "",
    website: client?.website ?? null,
    domain: siteDomain(client?.website),
    services: parseServices(client?.services),
    areas: splitAreas(client?.serviceArea),
    cadence: config.cadence,
    autoPublish: config.autoPublish,
    manual: isManualRequest(config.manualRequestedAt, now),
    wordpressConfigured: !!getBlogWpCreds(config),
    phone: client?.phone?.trim() || null,
    topic: null,
    research: null,
    recentPosts: [],
    sitePages: [],
    photos: [],
    videos: [],
    channels: SOCIAL_ENABLED ? config.channels.map((channel) => ({ channel, maxChars: CHANNEL_LIMITS[channel] })) : [],
  };
  const block = (reason: string): BlogContext => ({ ...base, blocked: reason });

  if (!client) return block("Client not found");
  if (!base.manual && !isDue(config.nextDueAt, now)) return block("NOT_DUE");
  // WordPress is optional: without it the post is kept in MagnetOS.
  const creds = getBlogWpCreds(config);
  if (!base.domain) return block("No website on the client record (Clients page)");
  if (base.services.length === 0) return block("No services on the client record (Clients page → services)");

  const siteUrl = `https://${base.domain}`; // redirects (www, http) are followed
  const [queued, lastResearch, wpPosts, ownPosts, photoCfg, sitePages] = await Promise.all([
    prisma.blogTopic.findFirst({
      where: { clientAccountId, status: "QUEUED" },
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
  ]);

  // Standalone "Research keywords" → a list for approval. A blog run (scheduled
  // or Create post) writes from the queue, or researches + auto-picks first and
  // then writes: it never waits for an approval.
  const standalone = base.manual && config.manualMode === "RESEARCH";
  let mode: BlogMode;
  if (standalone) {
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
    mode === "WRITE" && queued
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
      autoPick: !standalone,
      seedTopic: base.manual ? config.manualSeedTopic ?? null : null,
      location: config.location ?? locationNameFor(base.areas[0]),
      gscQueries: gscQueries.slice(0, 15),
      publishedKeywords: [...new Set(ownPosts.map((p) => p.keyword).filter(Boolean))].slice(0, 100),
      rejectNote: lastResearch?.status === "REJECTED" ? lastResearch.rejectNote ?? null : null,
    };
  }

  const [photos, videos] = mode === "WRITE" ? await Promise.all([blogPhotos(clientAccountId, photoCfg), blogVideos(config.youtubeChannel)]) : [[], []];

  return { ...base, mode, topic, research, recentPosts, sitePages, photos, videos };
}

/**
 * Read-only: the Photo Optimization folders are owned by that automation. The
 * optimized photos come first (vetted, renamed, geotagged); then the newest
 * photos from the client's own folder (not vetted).
 */
export async function blogPhotos(clientAccountId: string, photoCfg: PhotoAutomationConfig | null): Promise<BlogContext["photos"]> {
  const optimized = photoCfg?.optimizedFolderId
    ? (await listImagesRecursive(photoCfg.optimizedFolderId, null, 0).catch(() => []))
        .slice(0, MAX_PHOTOS)
        .map((f) => ({ driveFileId: f.id, name: f.name, source: "optimized" as const, folder: f.folderPath }))
    : [];
  const root = photoCfg
    ? await resolvePhotosFolder(clientAccountId, photoCfg).catch(() => null)
    : null;
  const own = root
    ? (await listImagesRecursive(root, photoCfg?.optimizedFolderId ?? null, 2).catch(() => []))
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
