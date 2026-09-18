import prisma from "@/lib/prisma";
import { batchGetReviews, groupByAccount } from "./api";
import { getClientGbpLocationNames } from "./linkage";
import type { GbpReview } from "./types";

type SyncReview = GbpReview & { clientAccountId: string };

/**
 * Strip NUL bytes (\u0000). Google review text occasionally contains them and
 * Postgres `text` columns reject them ("invalid byte sequence for encoding
 * UTF8: 0x00"), which would abort the whole client's sync.
 */
function clean<T extends string | null | undefined>(s: T): T {
  return (typeof s === "string" ? (s.replace(/\u0000/g, "") as T) : s);
}

/**
 * Build the upsert payload for one review. When Google already shows an owner
 * reply we force replyState=POSTED; otherwise we DON'T set replyState so a
 * locally-DRAFTED reply is preserved by the caller's `update` branch (a draft
 * we generated but haven't posted must survive a resync).
 */
export function reviewUpsertData(r: SyncReview) {
  const hasReply = !!r.reply;
  return {
    locationName: r.name,
    clientAccountId: r.clientAccountId,
    reviewer: clean(r.reviewer),
    starRating: r.starRating,
    comment: clean(r.comment) || null,
    reviewCreateTime: r.createTime ? new Date(r.createTime) : null,
    ownerReplyComment: clean(r.reply?.comment) ?? null,
    ownerReplyUpdateTime: r.reply?.updateTime ? new Date(r.reply.updateTime) : null,
    ...(hasReply
      ? {
          replyState: "POSTED" as const,
          postedAt: r.reply?.updateTime ? new Date(r.reply.updateTime) : new Date(),
        }
      : {}),
  };
}

/**
 * Pull all reviews for a client's linked locations and upsert them. Idempotent:
 * dedups on Google's reviewId, preserves local drafts, and never re-alerts (the
 * monitor phase reads firstSeenAt/alertedAt). Read-only to Google.
 */
export async function syncGbpReviewsForClient(
  clientAccountId: string
): Promise<{ synced: number; created: number }> {
  const locationNames = await getClientGbpLocationNames(clientAccountId);
  const byAccount = groupByAccount(locationNames);

  // 1) Gather all reviews from Google first, deduped by reviewId (duplicate
  //    location entries must not produce two concurrent upserts of one row).
  const byId = new Map<string, SyncReview>();
  for (const [accountName, locs] of byAccount) {
    const map = await batchGetReviews(accountName, locs);
    for (const reviews of map.values()) {
      for (const r of reviews) byId.set(r.reviewId, { ...r, clientAccountId });
    }
  }
  const all = [...byId.values()];
  if (all.length === 0) return { synced: 0, created: 0 };

  // 2) One query to learn which already exist (for the created count) instead
  //    of a findUnique per review.
  const ids = all.map((r) => r.reviewId);
  const existing = new Set(
    (await prisma.gbpReviewRecord.findMany({ where: { reviewId: { in: ids } }, select: { reviewId: true } }))
      .map((r) => r.reviewId)
  );

  // 3) Upsert with bounded concurrency — the remote VPS Postgres round-trip
  //    dominates, so a few in flight cuts wall time sharply vs. sequential.
  const CONCURRENCY = 6;
  for (let i = 0; i < all.length; i += CONCURRENCY) {
    await Promise.all(
      all.slice(i, i + CONCURRENCY).map((r) => {
        const data = reviewUpsertData(r);
        return prisma.gbpReviewRecord.upsert({
          where: { reviewId: r.reviewId },
          create: { reviewId: r.reviewId, ...data, replyState: r.reply ? "POSTED" : "NONE" },
          update: data,
        });
      })
    );
  }

  const created = all.reduce((n, r) => n + (existing.has(r.reviewId) ? 0 : 1), 0);
  return { synced: all.length, created };
}
