import Anthropic from "@anthropic-ai/sdk";
import type { GbpReview } from "./types";

/**
 * Draft an on-brand owner reply to a Google review. API-billed Haiku (same
 * pattern as src/lib/lsa/reply-drafter.ts), NOT the subscription-billed
 * review_responder sidecar skill. Review-first: callers show the draft to a
 * human before posting. Falls back to a rating-appropriate template when there's
 * no API key or the model errors.
 */

/** Voice inputs for a drafted reply. `businessInfo` accepts the client's brand
 *  context; `signature` + `replyInstructions` come from the per-client config. */
export type ReplyDraftOpts = {
  businessInfo?: string | null;
  signature?: string | null;
  replyInstructions?: string | null;
};

function normOpts(arg: string | ReplyDraftOpts | null | undefined): ReplyDraftOpts {
  if (arg == null) return {};
  if (typeof arg === "string") return { businessInfo: arg };
  return arg;
}

export function buildReplyPrompt(review: GbpReview, arg?: string | ReplyDraftOpts | null): string {
  const { businessInfo, signature, replyInstructions } = normOpts(arg);
  return [
    "You write the business owner's public reply to a Google review. Keep it warm, specific, and professional — at most 60 words.",
    "- 4–5 stars: thank them genuinely; reference their comment if it's specific.",
    "- 3 or fewer: acknowledge the concern, apologize briefly, and invite them to continue offline (do NOT argue, do NOT admit fault or legal liability, do NOT offer specific compensation).",
    "Never invent facts. No hashtags.",
    businessInfo ? `\nBUSINESS INFO:\n${businessInfo}` : "",
    replyInstructions ? `\nSTYLE RULES:\n${replyInstructions}` : "",
    signature ? `\nSIGN OFF AS:\n${signature}` : "Sign off naturally without a placeholder name.",
    `\nREVIEW (${review.starRating}/5) from ${review.reviewer}:\n${review.comment || "(no written comment)"}`,
    "\nReturn ONLY the reply text.",
  ].join("\n");
}

export function fallbackReply(review: GbpReview): string {
  if (review.starRating >= 4) {
    return `Thank you, ${review.reviewer}! We really appreciate you taking the time to share your experience.`;
  }
  return `Thank you for the feedback, ${review.reviewer}. We're sorry your experience fell short and we'd like to make it right — please reach out to us directly so we can help.`;
}

export async function draftReviewReply(
  review: GbpReview,
  opts?: string | ReplyDraftOpts | null
): Promise<string> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return fallbackReply(review);
  try {
    const client = new Anthropic({ apiKey });
    const res = await client.messages.create({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 300,
      messages: [{ role: "user", content: buildReplyPrompt(review, opts) }],
    });
    const text = res.content.find((b) => b.type === "text")?.text?.trim() ?? "";
    return text || fallbackReply(review);
  } catch {
    return fallbackReply(review);
  }
}
