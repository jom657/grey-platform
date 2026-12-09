import { featureClientWhere } from "@/lib/agencies/features";
import { locationUsableByClient } from "@/lib/agencies/google";
import type { GbpAutomationConfig } from "@prisma/client";
import prisma from "@/lib/prisma";
import { replyToReview } from "./api";
import { syncGbpReviewsForClient } from "./sync";
import { draftReviewReply } from "./reply-drafter";
import { pickVoiceExamples } from "./voice-examples";
import { notifyGbpReview } from "./notify";

/** A review at or below the client's negative threshold. */
export function isNegative(stars: number, threshold: number): boolean {
  return stars <= threshold;
}

/** Guardrail: auto-post only in AUTO_POST mode, at/above minStars, and strictly
 *  above the negative threshold. Negatives are never auto-posted. */
export function canAutoPost(
  stars: number,
  cfg: Pick<GbpAutomationConfig, "replyMode" | "autoPostMinStars" | "negativeThreshold">
): boolean {
  return cfg.replyMode === "AUTO_POST" && stars >= cfg.autoPostMinStars && stars > cfg.negativeThreshold;
}

const AUTO_DRAFT_CAP = 25; // bound per-tick LLM cost

/**
 * Monitor tick (every ~15 min): sync reviews for enabled clients, then alert on
 * genuinely-new reviews. The first monitored sync per client baselines silently
 * (stamps monitorBaselineAt) so switching a client on doesn't blast the backlog.
 */
export async function tickGbpMonitor(): Promise<{ ran: number; newReviews: number; alerted: number }> {
  const configs = await prisma.gbpAutomationConfig.findMany({
    where: { enabled: true, monitorEnabled: true, clientAccount: featureClientWhere("tool:gbp") },
  });
  let ran = 0;
  let newReviews = 0;
  let alerted = 0;
  for (const config of configs) {
    try {
      const { created } = await syncGbpReviewsForClient(config.clientAccountId);
      newReviews += created;
      ran++;

      if (!config.monitorBaselineAt) {
        // Silent baseline: mark everything currently known as already-alerted.
        await prisma.gbpReviewRecord.updateMany({
          where: { clientAccountId: config.clientAccountId, alertedAt: null },
          data: { alertedAt: new Date() },
        });
        await prisma.gbpAutomationConfig.update({
          where: { id: config.id },
          data: { monitorBaselineAt: new Date() },
        });
        continue;
      }

      const fresh = await prisma.gbpReviewRecord.findMany({
        where: { clientAccountId: config.clientAccountId, alertedAt: null },
        orderBy: { starRating: "asc" }, // negatives first
      });
      for (const record of fresh) {
        const kind = isNegative(record.starRating, config.negativeThreshold) ? "negative" : "new";
        await notifyGbpReview({ config, record, kind });
        await prisma.gbpReviewRecord.update({ where: { id: record.id }, data: { alertedAt: new Date() } });
        alerted++;
      }
    } catch (err) {
      console.error(`[gbp-monitor] client ${config.clientAccountId} failed:`, err instanceof Error ? err.message : err);
    }
  }
  return { ran, newReviews, alerted };
}

/** Auto-draft tick: pre-generate replies for un-replied reviews (AUTO_DRAFT/AUTO_POST). */
export async function tickGbpAutoDraft(): Promise<{ ran: number; drafted: number }> {
  const configs = await prisma.gbpAutomationConfig.findMany({
    where: { enabled: true, replyMode: { in: ["AUTO_DRAFT", "AUTO_POST"] }, clientAccount: featureClientWhere("tool:gbp") },
  });
  let ran = 0;
  let drafted = 0;
  for (const config of configs) {
    try {
      const account = await prisma.clientAccount.findUnique({
        where: { id: config.clientAccountId },
        select: { aiContext: true },
      });
      const pending = await prisma.gbpReviewRecord.findMany({
        where: { clientAccountId: config.clientAccountId, replyState: "NONE" },
        orderBy: { reviewCreateTime: "desc" },
        take: AUTO_DRAFT_CAP,
      });
      if (pending.length) ran++;
      for (const r of pending) {
        const examples = await pickVoiceExamples(config.clientAccountId, r.starRating);
        const text = await draftReviewReply(
          { reviewId: r.reviewId, name: r.locationName, reviewer: r.reviewer, starRating: r.starRating, comment: r.comment ?? "", createTime: r.reviewCreateTime?.toISOString() ?? "", reply: null },
          { businessInfo: account?.aiContext ?? null, signature: config.signature, replyInstructions: config.replyInstructions, examples },
          { clientAccountId: config.clientAccountId }
        );
        await prisma.gbpReviewRecord.update({
          where: { reviewId: r.reviewId },
          data: { draftText: text, replyState: "DRAFTED", draftedAt: new Date() },
        });
        drafted++;
      }
    } catch (err) {
      console.error(`[gbp-autodraft] client ${config.clientAccountId} failed:`, err instanceof Error ? err.message : err);
    }
  }
  return { ran, drafted };
}

/** Auto-post tick: post queued drafts that clear the guardrail. Atomic claim per review. */
export async function tickGbpAutoPost(): Promise<{ ran: number; posted: number }> {
  const configs = await prisma.gbpAutomationConfig.findMany({
    where: { enabled: true, replyMode: "AUTO_POST", clientAccount: featureClientWhere("tool:gbp") },
  });
  let ran = 0;
  let posted = 0;
  for (const config of configs) {
    try {
      const drafts = await prisma.gbpReviewRecord.findMany({
        where: { clientAccountId: config.clientAccountId, replyState: "DRAFTED", draftText: { not: null } },
      });
      const eligible = drafts.filter((r) => canAutoPost(r.starRating, config));
      if (eligible.length) ran++;
      for (const r of eligible) {
        // A stored review can outlive its link to the client.
        if (!(await locationUsableByClient(config.clientAccountId, r.locationName))) continue;
        // Atomic claim so overlapping ticks can't double-post.
        const claim = await prisma.gbpReviewRecord.updateMany({
          where: { reviewId: r.reviewId, replyState: "DRAFTED" },
          data: { replyState: "POSTED", autoPosted: true, postedAt: new Date() },
        });
        if (claim.count !== 1) continue;
        try {
          await replyToReview(r.locationName, r.reviewId, r.draftText ?? "");
          await prisma.gbpReviewRecord.update({
            where: { reviewId: r.reviewId },
            data: { ownerReplyComment: r.draftText, ownerReplyUpdateTime: new Date() },
          });
          posted++;
          const updated = await prisma.gbpReviewRecord.findUnique({ where: { reviewId: r.reviewId } });
          if (updated) await notifyGbpReview({ config, record: updated, kind: "autoPosted" });
        } catch (postErr) {
          // Revert the claim so a human (or the next tick) can retry.
          await prisma.gbpReviewRecord.update({
            where: { reviewId: r.reviewId },
            data: { replyState: "DRAFTED", autoPosted: false, postedAt: null },
          });
          console.error(`[gbp-autopost] post failed for ${r.reviewId}:`, postErr instanceof Error ? postErr.message : postErr);
        }
      }
    } catch (err) {
      console.error(`[gbp-autopost] client ${config.clientAccountId} failed:`, err instanceof Error ? err.message : err);
    }
  }
  return { ran, posted };
}
