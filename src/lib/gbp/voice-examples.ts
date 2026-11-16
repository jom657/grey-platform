import prisma from "@/lib/prisma";
import type { Prisma } from "@prisma/client";

/**
 * The client's own past replies, used to copy their voice. "Client-written" =
 * a reply is live on Google and MagnetOS didn't post it. Don't use `postedAt`
 * for this: sync stamps it on every reply it reads from Google. Manual posts set
 * `postedByUserId` and auto-posts set `autoPosted`, and sync writes neither, so
 * learning from these never loops our own AI style back in.
 */

export type VoiceExample = { starRating: number; review: string; reply: string };

export const VOICE_TRIM = 600;

export function clientWrittenReplyWhere(clientAccountId: string): Prisma.GbpReviewRecordWhereInput {
  return { clientAccountId, replyState: "POSTED", ownerReplyComment: { not: null }, postedByUserId: null, autoPosted: false };
}

export function ratingBand(stars: number): "positive" | "neutral" | "negative" {
  return stars >= 4 ? "positive" : stars === 3 ? "neutral" : "negative";
}

const BAND_STARS = { positive: [4, 5], neutral: [3], negative: [1, 2] } as const;

function trim(s: string): string {
  const t = s.trim();
  return t.length > VOICE_TRIM ? `${t.slice(0, VOICE_TRIM - 1).trimEnd()}…` : t;
}

export function toVoiceExample(rec: {
  starRating: number;
  comment: string | null;
  ownerReplyComment: string | null;
}): VoiceExample {
  return {
    starRating: rec.starRating,
    review: rec.comment?.trim() ? trim(rec.comment) : "(no written comment)",
    reply: trim(rec.ownerReplyComment ?? ""),
  };
}

const SELECT = { reviewId: true, starRating: true, comment: true, ownerReplyComment: true } as const;

export const LEARN_MIN = 5;
const LEARN_MAX = 40;
const LEARN_NEGATIVE_MAX = 10;

/** Replies to learn a voice from: up to 10 at ≤3★ first (so complaint handling
 *  is represented on mostly-5★ profiles), then ≥4★, 40 total, newest first. */
export async function collectLearnExamples(clientAccountId: string): Promise<VoiceExample[]> {
  const base = clientWrittenReplyWhere(clientAccountId);
  const negative = await prisma.gbpReviewRecord.findMany({
    where: { ...base, starRating: { lte: 3 } },
    orderBy: { reviewCreateTime: "desc" },
    take: LEARN_NEGATIVE_MAX,
    select: SELECT,
  });
  const positive = await prisma.gbpReviewRecord.findMany({
    where: { ...base, starRating: { gte: 4 } },
    orderBy: { reviewCreateTime: "desc" },
    take: LEARN_MAX - negative.length,
    select: SELECT,
  });
  return [...negative, ...positive].map(toVoiceExample);
}

/** Up to `limit` client-written replies, same rating band first, newest first.
 *  Never throws: a failed lookup just means drafting without examples. */
export async function pickVoiceExamples(
  clientAccountId: string,
  starRating: number,
  limit = 5
): Promise<VoiceExample[]> {
  try {
    const base = clientWrittenReplyWhere(clientAccountId);
    const same = await prisma.gbpReviewRecord.findMany({
      where: { ...base, starRating: { in: [...BAND_STARS[ratingBand(starRating)]] } },
      orderBy: [{ reviewCreateTime: "desc" }],
      take: limit,
      select: SELECT,
    });
    let rows = same;
    if (same.length < limit) {
      const rest = await prisma.gbpReviewRecord.findMany({
        where: { ...base, reviewId: { notIn: same.map((r) => r.reviewId) } },
        orderBy: [{ reviewCreateTime: "desc" }],
        take: limit - same.length,
        select: SELECT,
      });
      rows = [...same, ...rest];
    }
    return rows.map(toVoiceExample);
  } catch {
    return [];
  }
}
