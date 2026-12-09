import { draftPostBody, POST_STYLE_RULES } from "./drafter";
import type { PostContentProvider, PostContext, DraftedPost } from "./types";

/** Defensive parse of the stored postTopics JSON blob. */
export function parseTopics(raw: unknown): { topics: string[]; cursor: number } {
  if (!raw || typeof raw !== "object") return { topics: [], cursor: 0 };
  const r = raw as Record<string, unknown>;
  const topics = Array.isArray(r.topics)
    ? r.topics.filter((t): t is string => typeof t === "string" && t.trim() !== "")
    : [];
  const cursor = typeof r.cursor === "number" && r.cursor >= 0 ? r.cursor : 0;
  return { topics, cursor };
}

/**
 * Admin-seeded topic calendar: expand the next topic in the client's list into a
 * post, advancing a cursor. Empty list throws so the tick holds the post for a
 * human instead of publishing something off-topic.
 */
export const topicCalendarProvider: PostContentProvider = {
  key: "TOPIC_CALENDAR",
  async generate(ctx: PostContext): Promise<DraftedPost> {
    const { topics, cursor } = parseTopics(ctx.config.postTopics);
    if (topics.length === 0) {
      throw new Error("topic calendar empty — add topics in the post config");
    }
    const topic = topics[cursor % topics.length];
    const prompt = [
      POST_STYLE_RULES,
      `\nTOPIC FOR THIS POST: ${topic}`,
      ctx.businessInfo ? `\nBUSINESS INFO:\n${ctx.businessInfo}` : "",
      ctx.config.postInstructions ? `\nEXTRA STYLE RULES:\n${ctx.config.postInstructions}` : "",
    ].join("\n");
    const body = await draftPostBody(prompt, { clientAccountId: ctx.config.clientAccountId });
    return { body, angle: topic, suggestedCta: null };
  },
};
