import prisma from "@/lib/prisma";
import { provideLeadFeedback, leadResourceName } from "./ads-api";

export type SubmitRatingResult =
  | { ok: true; alreadySubmitted: boolean }
  | { error: string };

/**
 * Send one lead's rating to Google at most once. The lead is claimed
 * atomically (feedbackSubmitted false → true) before the call, so a double
 * click, a stale dialog or a second tab can't send it twice; a lead already
 * marked submitted returns `alreadySubmitted` without calling Google. The
 * claim is released only if Google rejects the rating, so it can be retried.
 */
export async function submitRatingOnce(
  lead: { id: string; lsaCustomerId: string; googleLeadId: string },
  rating: "GOOD" | "BAD",
  reason?: string
): Promise<SubmitRatingResult> {
  const claim = await prisma.lsaLead.updateMany({
    where: { id: lead.id, feedbackSubmitted: false },
    data: { feedbackSubmitted: true, rating },
  });
  if (claim.count !== 1) return { ok: true, alreadySubmitted: true };

  try {
    await provideLeadFeedback(
      lead.lsaCustomerId,
      leadResourceName(lead.lsaCustomerId, lead.googleLeadId),
      rating,
      reason
    );
  } catch (e) {
    await prisma.lsaLead.update({
      where: { id: lead.id },
      data: { feedbackSubmitted: false, rating: null },
    });
    return { error: e instanceof Error ? e.message : "Feedback failed" };
  }
  return { ok: true, alreadySubmitted: false };
}
