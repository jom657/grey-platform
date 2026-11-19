import prisma from "@/lib/prisma";
import { LsaMessageDirection, LsaMessageSource } from "@prisma/client";
import { humanizeService } from "./format";
import { judgeLead, isEligibleForRating } from "./auto-rate";
import {
  provideLeadFeedback,
  leadResourceName,
  adsQuotaPausedUntil,
  AdsQuotaPausedError,
} from "./ads-api";

const DEFAULT_LIMIT = 25;

/** Unattended submits per account per hourly run, spaced apart, so a backlog
 *  (718 queued on 2026-11-19) trickles out instead of bursting. */
export const AUTO_SUBMIT_PER_RUN = 5;
const AUTO_SUBMIT_GAP_MS = 3_000;

/** Only proposals at least this confident are submitted to Google unattended.
 *  BAD ratings dispute the lead for credit, so the floor is deliberately high. */
export const AUTO_SUBMIT_MIN_CONFIDENCE = 85;

/**
 * Submit high-confidence rating proposals to Google automatically for a client
 * with autoRateAutoSubmit on — no human review. Claim-guarded (atomic reserve on
 * feedbackSubmitted) so overlapping ticks can't double-submit; the claim is
 * reverted if Google rejects, so a human or the next tick can retry. Never
 * throws — a single failure can't abort the batch.
 */
export async function autoSubmitRatingsForCustomer(
  lsaCustomerId: string,
  opts?: { gapMs?: number }
): Promise<{ submitted: number; failed: number }> {
  const cfg = await prisma.lsaAutomationConfig.findUnique({ where: { lsaCustomerId } });
  if (!cfg?.autoRateAutoSubmit) return { submitted: 0, failed: 0 };
  // Google Ads quota is spent: leave proposals queued for a later run.
  if (adsQuotaPausedUntil(lsaCustomerId)) return { submitted: 0, failed: 0 };

  const leads = await prisma.lsaLead.findMany({
    where: {
      lsaCustomerId,
      feedbackSubmitted: false,
      ratingDismissedAt: null,
      ratingProposal: { in: ["GOOD", "BAD"] },
      ratingConfidence: { gte: AUTO_SUBMIT_MIN_CONFIDENCE },
    },
    orderBy: { ratingProposedAt: "asc" },
    take: AUTO_SUBMIT_PER_RUN,
  });

  const gapMs = opts?.gapMs ?? AUTO_SUBMIT_GAP_MS;
  let submitted = 0;
  let failed = 0;
  for (const [i, lead] of leads.entries()) {
    if (i > 0 && gapMs > 0) await new Promise((r) => setTimeout(r, gapMs));
    const rating = lead.ratingProposal as "GOOD" | "BAD";
    // Atomically reserve so a concurrent tick can't also submit this lead.
    const claim = await prisma.lsaLead.updateMany({
      where: { id: lead.id, feedbackSubmitted: false },
      data: { feedbackSubmitted: true, rating },
    });
    if (claim.count !== 1) continue; // another tick already claimed it
    try {
      await provideLeadFeedback(
        lsaCustomerId,
        leadResourceName(lsaCustomerId, lead.googleLeadId),
        rating,
        lead.ratingRationale ?? undefined
      );
      submitted += 1;
    } catch (err) {
      // Release the claim so it isn't stuck marked-submitted after a failed send.
      await prisma.lsaLead.update({
        where: { id: lead.id },
        data: { feedbackSubmitted: false, rating: null },
      });
      failed += 1;
      console.error(
        `[lsa-autorate] auto-submit lead ${lead.id} failed:`,
        err instanceof Error ? err.message : err
      );
      // Throttled: every further call would 429 too. Stop; the rest stay queued.
      if (err instanceof AdsQuotaPausedError) break;
    }
  }
  return { submitted, failed };
}

/**
 * Judge eligible MESSAGE leads for one LSA account and persist a proposal on
 * each. Never sends to Google — proposals await human submit. Per-lead errors
 * are swallowed so one bad lead can't abort the batch.
 */
export async function analyzeLeadsForCustomer(
  lsaCustomerId: string,
  opts?: { limit?: number }
): Promise<{ proposed: number }> {
  const cfg = await prisma.lsaAutomationConfig.findUnique({ where: { lsaCustomerId } });
  if (!cfg || (!cfg.rateMessageAnalysis && !cfg.rateCallAnalysis)) return { proposed: 0 };

  const leads = await prisma.lsaLead.findMany({
    where: {
      lsaCustomerId,
      feedbackSubmitted: false,
      ratingProposal: null,
      ratingDismissedAt: null,
    },
    orderBy: { lastMessageAt: "desc" },
    take: opts?.limit ?? DEFAULT_LIMIT,
    include: { messages: { orderBy: { sentAt: "asc" } } },
  });

  let proposed = 0;
  for (const lead of leads) {
    try {
      const isCall = lead.leadType === "PHONE_CALL";
      // Message leads: judge the text thread. Call leads: judge the transcript
      // (the CALL message's body, filled by the call-intel pipeline).
      const relevant = isCall
        ? lead.messages.filter(
            (m) => m.source === LsaMessageSource.CALL && m.body.trim().length > 0
          )
        : lead.messages.filter((m) => m.body.trim().length > 0);
      const hasConversation = isCall
        ? relevant.length > 0
        : relevant.some((m) => m.direction === LsaMessageDirection.INBOUND);
      if (!isEligibleForRating(lead, cfg, hasConversation)) continue;

      const conversationText = isCall
        ? relevant.map((m) => `Call transcript: ${m.body}`).join("\n\n")
        : lead.messages
            .map(
              (m) =>
                `${m.direction === LsaMessageDirection.INBOUND ? "Consumer" : "Business"}: ${m.body}`
            )
            .join("\n");

      const judgment = await judgeLead({
        conversationText,
        service: humanizeService(lead.serviceId),
        businessInfo: cfg.businessInfo,
        rateInstructions: cfg.rateInstructions,
        sensitivity: cfg.sensitivity,
      });
      if (!judgment) continue;

      await prisma.lsaLead.update({
        where: { id: lead.id },
        data: {
          ratingProposal: judgment.rating,
          ratingReasonCategory: judgment.reasonCategory,
          ratingRationale: judgment.rationale,
          ratingConfidence: judgment.confidence,
          ratingProposedAt: new Date(),
        },
      });
      proposed += 1;
    } catch (err) {
      console.error(
        `[lsa-autorate] lead ${lead.id} failed:`,
        err instanceof Error ? err.message : err
      );
    }
  }
  return { proposed };
}
