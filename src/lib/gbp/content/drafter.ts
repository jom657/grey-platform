import Anthropic from "@anthropic-ai/sdk";
import { stripDashes } from "../reply-drafter";

/**
 * Shared Haiku wrapper for GBP local-post copy. Mirrors reply-drafter.ts but,
 * unlike replies, a post has no safe generic fallback — an empty or templated
 * post published to a live listing is worse than none. So this THROWS on a
 * missing key or model error; the caller holds the post in QUEUED with the error.
 */
export async function draftPostBody(prompt: string): Promise<string> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY not set — cannot draft GBP post");
  const client = new Anthropic({ apiKey });
  const res = await client.messages.create({
    model: "claude-haiku-4-5-20251001",
    max_tokens: 400,
    messages: [{ role: "user", content: prompt }],
  });
  const text = res.content.find((b) => b.type === "text")?.text?.trim() ?? "";
  if (!text) throw new Error("GBP post drafter returned empty text");
  return stripDashes(text);
}

/** Rotating angles for the profile-based strategy. */
export const ANGLES = [
  "service spotlight",
  "seasonal tip",
  "common question answered",
  "why choose us / trust signal",
  "recent work / project highlight",
  "limited-time promo or reminder",
];

/** Shared post-copy rules appended to every strategy's prompt. */
export const POST_STYLE_RULES = [
  "You are the business owner writing a short Google Business Profile post.",
  "Write like a real local business, not marketing copy. 2 to 4 short sentences, under 1400 characters but aim for 40 to 70 words.",
  "Sound human: contractions, plain and specific. Vary how sentences open.",
  "Avoid AI and corporate cliches (no 'we're thrilled', 'your satisfaction is our priority', slogan taglines).",
  "Do NOT use dashes of any kind as punctuation. Use commas or separate sentences.",
  "Never invent facts, prices, or guarantees. No hashtags. At most one tasteful emoji, or none.",
  "Return ONLY the post text.",
].join("\n");
