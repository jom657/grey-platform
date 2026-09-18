import prisma from "@/lib/prisma";
import { LsaMessageDirection, LsaMessageSource } from "@prisma/client";
import { humanizeService } from "./format";
import { judgeLead, isEligibleForRating } from "./auto-rate";

const DEFAULT_LIMIT = 25;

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
