import prisma from "@/lib/prisma";
import { isMagnetConfigured } from "@/lib/magnet/db";
import { fetchAreaQueries } from "@/lib/blog/topics";
import {
  areaName,
  factCount,
  factsForArea,
  pickLocalArea,
  pickLocalService,
  type AreaFacts,
} from "@/lib/blog/local";

export type LocalPlan = {
  area: string;
  service: string;
  reusedPair: boolean;
  facts: AreaFacts;
  /** false only for a hand-picked area with no data facts (Create post). */
  requireDataFact: boolean;
  recentLocalPosts: { area: string; service: string | null; title: string; url: string | null }[];
};

/** Same cleanup as blogReviews: the reviewer's own words, first name + initial. */
const reviewText = (c: string | null) => (c ?? "").split(/\n\n\(Translated by Google\)|\(Original\)/)[0].trim();
const shortName = (full: string) => {
  const p = full.trim().split(/\s+/).filter(Boolean);
  return p.length < 2 ? p[0] ?? "A customer" : `${p[0]} ${p.at(-1)!.charAt(0).toUpperCase()}.`;
};

/** LOCAL posts store topic as "<service> in <area>"; recover the service. */
function serviceOf(topic: string, services: string[]): string | null {
  const t = topic.toLowerCase();
  return services.find((s) => t.startsWith(`${s.toLowerCase()} in `)) ?? null;
}

/**
 * Picks the area + service for a LOCAL post and gathers its facts. Every 5-star
 * review with text (not just the latest 30 the writer sees), the photos the run
 * already listed, and GSC queries naming an area. null = no area has any fact.
 */
export async function planLocalPost(args: {
  clientAccountId: string;
  magnetClientId: number | null;
  services: string[];
  areas: string[];
  photos: { driveFileId: string; name: string; folder: string }[];
  forcedArea: string | null;
}): Promise<LocalPlan | null> {
  const areas = args.forcedArea ? [args.forcedArea] : args.areas;
  if (areas.length === 0 || args.services.length === 0) return null;

  const [reviewRows, gscQueries, localPosts] = await Promise.all([
    prisma.gbpReviewRecord
      .findMany({
        where: { clientAccountId: args.clientAccountId, starRating: 5, comment: { not: null } },
        select: { reviewId: true, reviewer: true, comment: true },
      })
      .catch(() => []),
    args.magnetClientId && isMagnetConfigured()
      ? fetchAreaQueries(args.magnetClientId, areas.map(areaName)).catch(() => [])
      : Promise.resolve([]),
    prisma.blogPost.findMany({
      where: { clientAccountId: args.clientAccountId, kind: "LOCAL", status: { not: "REJECTED" } },
      orderBy: { createdAt: "desc" },
      select: { localArea: true, topic: true, title: true, wpUrl: true, createdAt: true },
    }),
  ]);

  const all: AreaFacts = {
    reviews: reviewRows
      .map((r) => ({ id: r.reviewId, name: shortName(r.reviewer), text: reviewText(r.comment) }))
      .filter((r) => r.text.length > 0),
    photos: args.photos.map((p) => ({ driveFileId: p.driveFileId, name: p.name, folder: p.folder })),
    gscQueries,
  };
  const factsByArea = new Map(areas.map((a) => [a, factsForArea(a, all)]));

  const usedAt = new Map<string, Date>();
  const usedPairs = new Map<string, Date>();
  for (const p of localPosts) {
    if (!p.localArea) continue;
    const key = areaName(p.localArea).toLowerCase();
    if (!usedAt.has(key)) usedAt.set(key, p.createdAt); // newest first
    const service = serviceOf(p.topic, args.services);
    const pk = service ? `${service.toLowerCase()}|${key}` : null;
    if (pk && !usedPairs.has(pk)) usedPairs.set(pk, p.createdAt);
  }

  const area = args.forcedArea ?? pickLocalArea(areas, factsByArea, usedAt);
  if (!area) return null;
  const facts = factsByArea.get(area)!;
  const { service, reused } = pickLocalService(args.services, area, facts, usedPairs);
  return {
    area,
    service,
    reusedPair: reused,
    facts,
    requireDataFact: !args.forcedArea || factCount(facts) > 0,
    recentLocalPosts: localPosts.slice(0, 10).map((p) => ({
      area: p.localArea ?? "",
      service: serviceOf(p.topic, args.services),
      title: p.title,
      url: p.wpUrl,
    })),
  };
}
