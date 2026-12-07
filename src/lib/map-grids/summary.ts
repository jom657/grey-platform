import { MISSING_RANK } from "./constants";
import type { GridTarget, KeywordSummary, MapsItem, StoredCompetitor } from "./types";

const round1 = (n: number) => Math.round(n * 10) / 10;

export function normaliseTitle(s: string | undefined | null): string {
  return (s ?? "").toLowerCase().replace(/[^a-z0-9\s]/g, "").replace(/\s+/g, " ").trim();
}

/** place_id, else cid, else (only when the target stores neither) normalised title. */
function matchesTarget(item: MapsItem, target: GridTarget): boolean {
  if (target.placeId) return item.place_id === target.placeId;
  if (target.cid) return item.cid === target.cid;
  const t = normaliseTitle(target.businessName);
  return t !== "" && normaliseTitle(item.title) === t;
}

/**
 * Rank (rank_group) of the target in one point's items, or null. A place_id
 * match wins over an earlier item that only matches by cid or title.
 */
export function findRank(items: MapsItem[], target: GridTarget): number | null {
  const maps = items.filter((i) => i.type === "maps_search");
  const hits = maps.filter((i) => matchesTarget(i, target));
  if (hits.length === 0) return null;
  const rank = hits[0].rank_group;
  return typeof rank === "number" ? rank : null;
}

export function summariseKeyword(keyword: string, ranks: (number | null)[]): KeywordSummary {
  const n = ranks.length;
  const total = ranks.reduce<number>((s, r) => s + (r ?? MISSING_RANK), 0);
  return {
    keyword,
    avgRank: n ? round1(total / n) : MISSING_RANK,
    top3: ranks.filter((r) => r !== null && r <= 3).length,
    top10: ranks.filter((r) => r !== null && r <= 10).length,
    found: ranks.filter((r) => r !== null).length,
    ranks,
  };
}

/** Top-3 points as a percentage of all points, 1 decimal. */
export function shareOfLocalVoice(top3: number, points: number): number {
  return points > 0 ? round1((top3 / points) * 100) : 0;
}

/**
 * Businesses in the top 3 ahead of the client (client null = behind everyone),
 * across all results. Top `limit` by count; avgRank counts absent points as 21.
 */
export function topCompetitors(
  results: { items: MapsItem[]; clientRank: number | null }[],
  target: GridTarget,
  limit = 5,
): StoredCompetitor[] {
  type Acc = { placeId: string | null; title: string; rating: number | null; reviews: number | null; rankSum: number; seen: number; beats: number };
  const acc = new Map<string, Acc>();
  for (const { items, clientRank } of results) {
    const seenHere = new Set<string>();
    for (const item of items) {
      if (item.type !== "maps_search" || typeof item.rank_group !== "number") continue;
      if (matchesTarget(item, target)) continue;
      const key = item.place_id ?? (item.cid ? `cid:${item.cid}` : `t:${normaliseTitle(item.title)}`);
      if (!item.place_id && !item.cid && !normaliseTitle(item.title)) continue;
      if (seenHere.has(key)) continue;
      seenHere.add(key);
      let a = acc.get(key);
      if (!a) {
        a = { placeId: item.place_id ?? null, title: item.title ?? "", rating: null, reviews: null, rankSum: 0, seen: 0, beats: 0 };
        acc.set(key, a);
      }
      if (item.rating?.value != null) a.rating = item.rating.value;
      if (item.rating?.votes_count != null) a.reviews = item.rating.votes_count;
      a.rankSum += item.rank_group;
      a.seen += 1;
      if (item.rank_group <= 3 && (clientRank === null || clientRank > item.rank_group)) a.beats += 1;
    }
  }
  const points = results.length;
  return [...acc.values()]
    .filter((a) => a.beats > 0)
    .map((a) => ({
      placeId: a.placeId,
      title: a.title,
      rating: a.rating,
      reviews: a.reviews,
      avgRank: round1((a.rankSum + (points - a.seen) * MISSING_RANK) / points),
      beatsInTop3: a.beats,
    }))
    .sort((x, y) => y.beatsInTop3 - x.beatsInTop3 || x.avgRank - y.avgRank)
    .slice(0, limit);
}
