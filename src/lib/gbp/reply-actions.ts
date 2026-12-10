import { locationUsableByClient } from "@/lib/agencies/google";
import { featureBlockFor } from "@/lib/agencies/features";
import prisma from "@/lib/prisma";
import { isGbpConfigured } from "@/lib/gbp/oauth";
import { replyToReview, deleteReply } from "@/lib/gbp/api";
import { draftReviewReply } from "@/lib/gbp/reply-drafter";
import { pickVoiceExamples } from "@/lib/gbp/voice-examples";
import type { GbpDb } from "@/lib/gbp/config";
import type { GbpReview } from "@/lib/gbp/types";

type Result = { ok: true } | { error: string };

/** Rebuild a GbpReview shape from a stored record (for the drafter). */
function recordToReview(rec: {
  reviewId: string;
  locationName: string;
  reviewer: string;
  starRating: number;
  comment: string | null;
  reviewCreateTime: Date | null;
}): GbpReview {
  return {
    reviewId: rec.reviewId,
    name: rec.locationName,
    reviewer: rec.reviewer,
    starRating: rec.starRating,
    comment: rec.comment ?? "",
    createTime: rec.reviewCreateTime?.toISOString() ?? "",
    reply: null,
  };
}

/** Load a review through `db` (a tenant db only sees its agency's) and check `tool:gbp`. */
async function loadReview(db: GbpDb, reviewId: string) {
  const rec = await db.gbpReviewRecord.findFirst({ where: { reviewId } });
  if (!rec) return { rec: null, error: "Not found" };
  const blocked = await featureBlockFor(rec.clientAccountId, ["tool:gbp"], "Business Profile");
  if (blocked) return { rec: null, error: blocked };
  return { rec, error: null };
}

/** Draft an AI reply for a stored review and queue it (replyState=DRAFTED). */
export async function draftGbpReplyWith(db: GbpDb, reviewId: string): Promise<{ text: string } | { error: string }> {
  const loaded = await loadReview(db, reviewId);
  if (loaded.error) return { error: loaded.error };
  const rec = loaded.rec;
  if (!(await isGbpConfigured({ clientAccountId: rec.clientAccountId }))) return { error: "GBP is not configured" };
  const [cfg, account, examples] = await Promise.all([
    db.gbpAutomationConfig.findFirst({ where: { clientAccountId: rec.clientAccountId } }),
    // Reads only, after the review is proven visible to this db.
    prisma.clientAccount.findUnique({ where: { id: rec.clientAccountId }, select: { aiContext: true } }),
    pickVoiceExamples(rec.clientAccountId, rec.starRating),
  ]);
  try {
    const text = await draftReviewReply(recordToReview(rec), {
      businessInfo: account?.aiContext ?? null,
      signature: cfg?.signature ?? null,
      replyInstructions: cfg?.replyInstructions ?? null,
      examples,
    }, { clientAccountId: rec.clientAccountId });
    await db.gbpReviewRecord.update({
      where: { id: rec.id },
      data: { draftText: text, replyState: "DRAFTED", draftedAt: new Date() },
    });
    return { text };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Draft failed" };
  }
}

/** Post a reply for a stored review to Google, then mark it POSTED. */
export async function postGbpReplyWith(db: GbpDb, reviewId: string, text: string, userId: string): Promise<Result> {
  const body = text.trim();
  if (!body) return { error: "Reply text is required" };
  const loaded = await loadReview(db, reviewId);
  if (loaded.error) return { error: loaded.error };
  const rec = loaded.rec;
  if (!(await isGbpConfigured({ clientAccountId: rec.clientAccountId }))) return { error: "GBP is not configured" };
  if (!(await locationUsableByClient(rec.clientAccountId, rec.locationName))) {
    return { error: "This location isn't linked to the client's agency any more" };
  }
  try {
    await replyToReview(rec.locationName, reviewId, body);
    await db.gbpReviewRecord.update({
      where: { id: rec.id },
      data: {
        replyState: "POSTED",
        ownerReplyComment: body,
        ownerReplyUpdateTime: new Date(),
        postedAt: new Date(),
        postedByUserId: userId,
        autoPosted: false,
      },
    });
    return { ok: true };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Failed to post reply" };
  }
}

/** Drop a queued draft (DRAFTED to NONE). Nothing goes to Google. */
export async function discardGbpReplyDraftWith(db: GbpDb, reviewId: string): Promise<Result> {
  const loaded = await loadReview(db, reviewId);
  if (loaded.error) return { error: loaded.error };
  const res = await db.gbpReviewRecord.updateMany({
    where: { id: loaded.rec.id, replyState: "DRAFTED" },
    data: { replyState: "NONE", draftText: null, draftedAt: null },
  });
  if (res.count !== 1) return { error: "Already handled" };
  return { ok: true };
}

/** Delete the owner reply for a stored review on Google, then reset its state. */
export async function deleteGbpReplyWith(db: GbpDb, reviewId: string): Promise<Result> {
  const loaded = await loadReview(db, reviewId);
  if (loaded.error) return { error: loaded.error };
  const rec = loaded.rec;
  if (!(await isGbpConfigured({ clientAccountId: rec.clientAccountId }))) return { error: "GBP is not configured" };
  if (!(await locationUsableByClient(rec.clientAccountId, rec.locationName))) {
    return { error: "This location isn't linked to the client's agency any more" };
  }
  try {
    await deleteReply(rec.locationName, reviewId);
    await db.gbpReviewRecord.update({
      where: { id: rec.id },
      data: {
        replyState: "NONE",
        ownerReplyComment: null,
        ownerReplyUpdateTime: null,
        draftText: null,
        draftedAt: null,
        postedAt: null,
        postedByUserId: null,
        autoPosted: false,
      },
    });
    return { ok: true };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Failed to delete reply" };
  }
}
