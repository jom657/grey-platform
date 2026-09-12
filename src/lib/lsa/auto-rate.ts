import Anthropic from "@anthropic-ai/sdk";

export type RatingReasonCategory =
  | "SPAM"
  | "OUT_OF_AREA"
  | "WRONG_SERVICE"
  | "NOT_SERIOUS"
  | "VALID";

export type LeadJudgment = {
  rating: "GOOD" | "BAD";
  reasonCategory: RatingReasonCategory;
  rationale: string;
  confidence: number;
};

const CATEGORIES: RatingReasonCategory[] = [
  "SPAM",
  "OUT_OF_AREA",
  "WRONG_SERVICE",
  "NOT_SERIOUS",
  "VALID",
];

function sensitivityGuidance(s: number): string {
  if (s <= 33)
    return "Be conservative: only rate BAD when the lead is unmistakably invalid (clear spam, or plainly out of area / wrong service).";
  if (s >= 67)
    return "Be aggressive: rate BAD unless the lead is clearly a real, in-area, in-service prospect.";
  return "Be balanced: rate BAD when the lead clearly will not convert for this business.";
}

export function buildJudgePrompt(input: {
  conversationText: string;
  service: string | null;
  businessInfo: string | null;
  rateInstructions: string | null;
  sensitivity: number;
}): string {
  return [
    "You classify a Google Local Services Ads MESSAGE lead to decide whether the business should dispute it for a billing credit.",
    "Pick ONE reasonCategory:",
    "- SPAM: bot / not a real inquiry.",
    "- OUT_OF_AREA: outside the business's service area.",
    "- WRONG_SERVICE: wants a service the business does not offer.",
    "- NOT_SERIOUS: real person but no genuine intent (tire-kicker, wrong number).",
    "- VALID: a legitimate prospect worth keeping (do NOT dispute).",
    `Intensity: ${input.sensitivity}/100. ${sensitivityGuidance(input.sensitivity)}`,
    input.service ? `\nSERVICE: ${input.service}` : "",
    input.businessInfo ? `\nBUSINESS INFO:\n${input.businessInfo}` : "",
    input.rateInstructions ? `\nBUSINESS RATING RULES:\n${input.rateInstructions}` : "",
    `\nCONVERSATION:\n${input.conversationText}`,
    '\nReturn ONLY JSON: {"reasonCategory": "...", "rationale": "<one sentence>", "confidence": <0-100>}',
  ].join("\n");
}

export function parseJudgment(raw: string): LeadJudgment | null {
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return null;
  let obj: unknown;
  try {
    obj = JSON.parse(match[0]);
  } catch {
    return null;
  }
  if (!obj || typeof obj !== "object") return null;
  const r = obj as Record<string, unknown>;
  const category = r.reasonCategory;
  if (
    typeof category !== "string" ||
    !CATEGORIES.includes(category as RatingReasonCategory)
  ) {
    return null;
  }
  const reasonCategory = category as RatingReasonCategory;
  const rationale = typeof r.rationale === "string" ? r.rationale : "";
  const rawConf = typeof r.confidence === "number" ? r.confidence : 0;
  const confidence = Math.max(0, Math.min(100, Math.round(rawConf)));
  return {
    rating: reasonCategory === "VALID" ? "GOOD" : "BAD",
    reasonCategory,
    rationale,
    confidence,
  };
}

export function isEligibleForRating(
  lead: {
    leadType: string;
    feedbackSubmitted: boolean;
    ratingProposal: string | null;
    ratingDismissedAt: Date | null;
  },
  cfg: { rateMessageAnalysis: boolean; rateCallAnalysis: boolean },
  hasConversation: boolean
): boolean {
  if (lead.feedbackSubmitted || lead.ratingProposal !== null || lead.ratingDismissedAt !== null) {
    return false;
  }
  if (!hasConversation) return false; // message text, or a call transcript
  if (lead.leadType === "MESSAGE") return cfg.rateMessageAnalysis;
  if (lead.leadType === "PHONE_CALL") return cfg.rateCallAnalysis;
  return false;
}

export async function judgeLead(input: {
  conversationText: string;
  service: string | null;
  businessInfo: string | null;
  rateInstructions: string | null;
  sensitivity: number;
}): Promise<LeadJudgment | null> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey || !input.conversationText.trim()) return null;
  try {
    const client = new Anthropic({ apiKey });
    const res = await client.messages.create({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 400,
      messages: [{ role: "user", content: buildJudgePrompt(input) }],
    });
    const text = res.content.find((b) => b.type === "text")?.text ?? "";
    return parseJudgment(text);
  } catch {
    return null;
  }
}
