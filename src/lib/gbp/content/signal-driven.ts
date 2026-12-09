import prisma from "@/lib/prisma";
import { draftPostBody, POST_STYLE_RULES } from "./drafter";
import type { PostContentProvider, PostContext, DraftedPost } from "./types";

/** Month (0-11) → a seasonal hook. Generic enough for any local service business. */
const SEASONAL: Record<number, string> = {
  0: "the new year and post-winter checkups",
  1: "late winter maintenance before spring",
  2: "spring prep and early-season bookings",
  3: "spring cleaning and seasonal tune-ups",
  4: "getting ready for the busy summer season",
  5: "peak summer demand",
  6: "mid-summer maintenance",
  7: "late summer and back-to-school season",
  8: "fall prep before the weather turns",
  9: "autumn cleanup and winter prep",
  10: "getting ready for winter",
  11: "the holiday season and year-end scheduling",
};

export function pickSeasonalNote(date: Date): string {
  return SEASONAL[date.getUTCMonth()] ?? "this season";
}

/**
 * Signal-driven: pick the strongest live signal (a recent 4-5 star review, else a
 * service, else the season) and write a post around it. Hands-off and always has
 * something concrete to say.
 */
export const signalDrivenProvider: PostContentProvider = {
  key: "SIGNAL_DRIVEN",
  async generate(ctx: PostContext): Promise<DraftedPost> {
    const review = await prisma.gbpReviewRecord.findFirst({
      where: { clientAccountId: ctx.config.clientAccountId, starRating: { gte: 4 }, comment: { not: null } },
      orderBy: { reviewCreateTime: "desc" },
    });

    const season = pickSeasonalNote(new Date());
    let angle: string;
    let signal: string;
    if (review?.comment) {
      angle = "review highlight";
      signal = `Reference this recent ${review.starRating}-star review naturally (do not quote it verbatim, do not use the reviewer's name): "${review.comment}"`;
    } else if (ctx.services?.length) {
      angle = "service";
      signal = `Spotlight one of these services: ${ctx.services.join(", ")}`;
    } else {
      angle = "seasonal";
      signal = `Tie the post to ${season}`;
    }

    const prompt = [
      POST_STYLE_RULES,
      `\nSEASON CONTEXT: ${season}`,
      `\nSIGNAL: ${signal}`,
      ctx.businessInfo ? `\nBUSINESS INFO:\n${ctx.businessInfo}` : "",
      ctx.config.postInstructions ? `\nEXTRA STYLE RULES:\n${ctx.config.postInstructions}` : "",
    ].join("\n");

    const body = await draftPostBody(prompt, { clientAccountId: ctx.config.clientAccountId });
    return { body, angle, suggestedCta: null };
  },
};
