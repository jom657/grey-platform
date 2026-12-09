import { randomUUID } from "node:crypto";
import { runSidecarPrompt, type SidecarUsage } from "@/lib/agents/skills/sidecar";
import { stripDashes } from "../reply-drafter";

/**
 * Shared GBP local-post copy writer: one `claude -p` on the Claude Code sidecar
 * (Max subscription), never the API key. Unlike replies, a post has no safe
 * generic fallback (an empty or templated post on a live listing is worse than
 * none), so this THROWS when the sidecar is missing, errors or returns nothing;
 * the caller holds the post in QUEUED with the error.
 */
export async function draftPostBody(prompt: string, usage?: SidecarUsage): Promise<string> {
  if (!process.env.CLAUDE_SIDECAR_URL || !process.env.CLAUDE_SIDECAR_TOKEN) {
    throw new Error("Claude Code sidecar not configured, cannot draft GBP post");
  }
  const out = await runSidecarPrompt({
    runId: `gbp-post-copy-${randomUUID()}`,
    skillName: "gbp-post-copy",
    prompt,
    ...(usage ? { usage } : {}),
  });
  const text = out.trim();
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
