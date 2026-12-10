import { draftPostBody, ANGLES, POST_STYLE_RULES } from "./drafter";
import type { PostContentProvider, PostContext, DraftedPost } from "./types";

/**
 * Profile + rotating angles: draft from the client's business info, cycling
 * through a fixed set of angles so successive posts don't repeat. Zero per-client
 * seeding — the default strategy.
 */
export const profileAnglesProvider: PostContentProvider = {
  key: "PROFILE_ANGLES",
  async generate(ctx: PostContext): Promise<DraftedPost> {
    // Rotate deterministically off the count of already-used images (a cheap,
    // monotonically-growing per-client counter) with a time fallback.
    const used = Array.isArray(ctx.config.postUsedImageFileIds)
      ? (ctx.config.postUsedImageFileIds as unknown[]).length
      : 0;
    const angle = ANGLES[(used + new Date().getUTCDate()) % ANGLES.length];

    const prompt = [
      POST_STYLE_RULES,
      `\nANGLE FOR THIS POST: ${angle}`,
      ctx.businessInfo ? `\nBUSINESS INFO:\n${ctx.businessInfo}` : "",
      ctx.services?.length ? `\nSERVICES: ${ctx.services.join(", ")}` : "",
      ctx.config.postInstructions ? `\nEXTRA STYLE RULES:\n${ctx.config.postInstructions}` : "",
    ].join("\n");

    const body = await draftPostBody(prompt, { clientAccountId: ctx.config.clientAccountId });
    return { body, angle, suggestedCta: null };
  },
};
