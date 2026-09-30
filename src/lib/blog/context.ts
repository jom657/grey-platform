import type { BlogCadence, SocialChannel } from "@prisma/client";
import prisma from "@/lib/prisma";
import { getOrCreateBlogConfig, getBlogWpCreds, isDue } from "@/lib/blog/config";
import { wpListPosts } from "@/lib/wordpress/client";
import { suggestTopics, type TopicSuggestion } from "@/lib/blog/topics";
import { parseServices } from "@/lib/photos/config";
import { listImagesRecursive } from "@/lib/photos/drive";
import { CHANNEL_LIMITS } from "@/lib/blog/constants";

export const MAX_PHOTOS = 12;

export type BlogContext = {
  blocked: string | null;
  clientName: string;
  website: string | null;
  domain: string | null;
  services: string[];
  areas: string[];
  cadence: BlogCadence;
  autoPublish: boolean;
  /** A "Create post" run: always saved as a draft, doesn't move the schedule. */
  manual: boolean;
  wordpressConfigured: boolean;
  topic:
    | { source: "QUEUED"; id: string; topic: string; keyword: string | null; notes: string | null }
    | { source: "AGENT"; suggestions: TopicSuggestion[] };
  recentPosts: { title: string; url: string }[];
  photos: { driveFileId: string; name: string }[];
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

/**
 * Everything one run needs. `blocked` = "NOT_DUE" (skip quietly) or a setup
 * problem the team must fix. Optional data (GSC, the WordPress post list,
 * photos) comes back empty instead of failing the run.
 */
export async function buildBlogContext(clientAccountId: string, now = new Date()): Promise<BlogContext> {
  const [client, config] = await Promise.all([
    prisma.clientAccount.findUnique({
      where: { id: clientAccountId },
      select: { businessName: true, website: true, services: true, serviceArea: true, magnetClientId: true },
    }),
    getOrCreateBlogConfig(clientAccountId),
  ]);
  const base: BlogContext = {
    blocked: null,
    clientName: client?.businessName ?? "",
    website: client?.website ?? null,
    domain: siteDomain(client?.website),
    services: parseServices(client?.services),
    areas: splitAreas(client?.serviceArea),
    cadence: config.cadence,
    autoPublish: config.autoPublish,
    manual: isManualRequest(config.manualRequestedAt, now),
    wordpressConfigured: !!getBlogWpCreds(config),
    topic: { source: "AGENT", suggestions: [] },
    recentPosts: [],
    photos: [],
    channels: config.channels.map((channel) => ({ channel, maxChars: CHANNEL_LIMITS[channel] })),
  };
  const block = (reason: string): BlogContext => ({ ...base, blocked: reason });

  if (!client) return block("Client not found");
  if (!base.manual && !isDue(config.nextDueAt, now)) return block("NOT_DUE");
  // WordPress is optional: without it the post is kept in MagnetOS and the
  // social channels can still go out (without the blog link).
  const creds = getBlogWpCreds(config);
  if (!base.domain) return block("No website on the client record (Clients page)");
  if (base.services.length === 0) return block("No services on the client record (Clients page → services)");

  const [queued, wpPosts, ownPosts, photoCfg] = await Promise.all([
    prisma.blogTopic.findFirst({
      where: { clientAccountId, status: "QUEUED" },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      select: { id: true, topic: true, keyword: true, notes: true },
    }),
    creds ? wpListPosts(creds, 20).catch(() => []) : Promise.resolve([]),
    prisma.blogPost.findMany({
      where: { clientAccountId, status: { not: "REJECTED" } },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: { title: true, wpUrl: true },
    }),
    prisma.photoAutomationConfig.findUnique({ where: { clientAccountId }, select: { optimizedFolderId: true } }),
  ]);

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

  const topic: BlogContext["topic"] = queued
    ? { source: "QUEUED", ...queued }
    : {
        source: "AGENT",
        suggestions: await suggestTopics({
          magnetClientId: client.magnetClientId,
          services: base.services,
          areas: base.areas,
          covered: recentPosts.flatMap((p) => [p.title, p.url]),
        }),
      };

  // Read-only: the Photo Optimization automation owns this folder.
  const photos = photoCfg?.optimizedFolderId
    ? (await listImagesRecursive(photoCfg.optimizedFolderId, null, 0).catch(() => []))
        .slice(0, MAX_PHOTOS)
        .map((f) => ({ driveFileId: f.id, name: f.name }))
    : [];

  return { ...base, topic, recentPosts, photos };
}
