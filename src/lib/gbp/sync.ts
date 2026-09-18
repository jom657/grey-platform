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
  let synced = 0;
  let created = 0;
  for (const [accountName, locationNames] of byAccount) {
    const map = await batchGetReviews(accountName, locationNames);
    for (const reviews of map.values()) {
      for (const r of reviews) {
        const data = reviewUpsertData({ ...r, clientAccountId });
        const existing = await prisma.gbpReviewRecord.findUnique({
          where: { reviewId: r.reviewId },
          select: { id: true },
        });
        await prisma.gbpReviewRecord.upsert({
          where: { reviewId: r.reviewId },
          create: { reviewId: r.reviewId, ...data, replyState: r.reply ? "POSTED" : "NONE" },
          update: data,
        });
        synced++;
        if (!existing) created++;
      }
    }
  }
  return { synced, created };
}
