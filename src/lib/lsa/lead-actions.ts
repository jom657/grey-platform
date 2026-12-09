import prisma from "@/lib/prisma";
import { LsaLeadStatus, LsaMessageDirection, LsaMessageSource } from "@prisma/client";
import { appendLeadConversation, leadResourceName } from "@/lib/lsa/ads-api";
import { submitRatingOnce } from "@/lib/lsa/submit-rating";
import { lsaDigits } from "@/lib/lsa/clients";

/**
 * Lead writes shared by the team pages and the agency portal. The caller has
 * already proven the client owns `lsaCustomerId`; these also check that the
 * lead belongs to that id, so a lead id from another account is never touched.
 * Sends still go through `appendLeadConversation`, which obeys OUTBOUND_MODE.
 */

type Result = { ok: true } | { error: string };

async function ownedLead(lsaCustomerId: string, leadId: string) {
  // An id with no digits would match any lead stored without digits.
  if (!lsaDigits(lsaCustomerId)) return null;
  const lead = await prisma.lsaLead.findUnique({ where: { id: leadId } });
  if (!lead || lsaDigits(lead.lsaCustomerId) !== lsaDigits(lsaCustomerId)) return null;
  return lead;
}

export async function setLsaLeadStatusWith(
  lsaCustomerId: string,
  leadId: string,
  status: "BOOKED" | "ARCHIVED" | "NEW",
): Promise<Result> {
  if (!(await ownedLead(lsaCustomerId, leadId))) return { error: "Not found" };
  // Internal-only status: never written to Google (lead_status is read-only).
  await prisma.lsaLead.update({
    where: { id: leadId },
    data: {
      status: LsaLeadStatus[status],
      ...(status === "BOOKED" || status === "ARCHIVED" ? { nextFollowupAt: null, sequenceComplete: true } : {}),
    },
  });
  return { ok: true };
}

export async function sendLsaReplyWith(
  lsaCustomerId: string,
  leadId: string,
  text: string,
  // LsaMessage has no author column yet; callers pass the sender for when it does.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _userId: string,
): Promise<Result> {
  const body = text.trim();
  if (!body) return { error: "Message is empty" };
  const lead = await ownedLead(lsaCustomerId, leadId);
  if (!lead) return { error: "Not found" };
  try {
    await appendLeadConversation(lead.lsaCustomerId, leadResourceName(lead.lsaCustomerId, lead.googleLeadId), body);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Send failed" };
  }
  await prisma.lsaMessage.create({
    data: { leadId, direction: LsaMessageDirection.OUTBOUND, source: LsaMessageSource.MANUAL, body },
  });
  // A person took over: stop the automatic follow-ups.
  await prisma.lsaLead.update({
    where: { id: leadId },
    data: { lastMessageAt: new Date(), nextFollowupAt: null, sequenceComplete: true },
  });
  return { ok: true };
}

export async function dismissLsaProposalWith(lsaCustomerId: string, leadId: string): Promise<Result> {
  if (!(await ownedLead(lsaCustomerId, leadId))) return { error: "Not found" };
  const claim = await prisma.lsaLead.updateMany({
    where: { id: leadId, ratingDismissedAt: null, feedbackSubmitted: false },
    data: { ratingDismissedAt: new Date() },
  });
  return claim.count === 1 ? { ok: true } : { error: "Already handled" };
}

export async function submitLsaProposalWith(lsaCustomerId: string, leadId: string): Promise<Result> {
  const lead = await ownedLead(lsaCustomerId, leadId);
  if (!lead) return { error: "Not found" };
  if (lead.ratingProposal !== "GOOD" && lead.ratingProposal !== "BAD") {
    return { error: "No proposal to submit for this lead" };
  }
  const res = await submitRatingOnce(lead, lead.ratingProposal, lead.ratingRationale ?? undefined);
  if ("error" in res) return { error: res.error };
  return res.alreadySubmitted ? { error: "Already handled" } : { ok: true };
}

/** Rate a lead by hand (GOOD / BAD) at most once; a second rating is "Already handled". */
export async function submitLsaFeedbackWith(
  lsaCustomerId: string,
  leadId: string,
  rating: "GOOD" | "BAD",
  reason?: string,
): Promise<Result> {
  const lead = await ownedLead(lsaCustomerId, leadId);
  if (!lead) return { error: "Not found" };
  const res = await submitRatingOnce(lead, rating, reason);
  if ("error" in res) return { error: res.error };
  return res.alreadySubmitted ? { error: "Already handled" } : { ok: true };
}
