import prisma from "@/lib/prisma";
import { retrieveContext } from "@/lib/agents/retrieval/rag";
import { draftPostBody, POST_STYLE_RULES, ANGLES } from "./drafter";
import type { PostContentProvider, PostContext, DraftedPost } from "./types";

/**
 * KB-grounded: retrieve the client's knowledge-base chunks (via the bridged
 * agents Client) and ground the post in real facts + voice. Falls back to a
 * profile-style prompt when the client has no bridged KB or retrieval fails —
 * never blocks a post on missing KB.
 */
export const kbGroundedProvider: PostContentProvider = {
  key: "KB_GROUNDED",
  async generate(ctx: PostContext): Promise<DraftedPost> {
    const angle = ANGLES[new Date().getUTCDate() % ANGLES.length];

    let chunks: { content: string; title: string }[] = [];
    try {
      const bridged = await prisma.client.findUnique({
        where: { clientAccountId: ctx.config.clientAccountId },
        select: { id: true },
      });
      if (bridged) {
        const query =
          [ctx.businessInfo, ctx.services?.join(", "), angle].filter(Boolean).join(" ") ||
          "brand voice and services";
        chunks = await retrieveContext(bridged.id, query, 5);
      }
    } catch {
      chunks = [];
    }

    const kb = chunks.length
      ? `\nKNOWLEDGE BASE CONTEXT (use for facts + voice, do not copy verbatim):\n${chunks
          .map((c) => `- ${c.content}`)
          .join("\n")}`
      : "";

    const prompt = [
      POST_STYLE_RULES,
      `\nANGLE FOR THIS POST: ${angle}`,
      ctx.businessInfo ? `\nBUSINESS INFO:\n${ctx.businessInfo}` : "",
      kb,
      ctx.config.postInstructions ? `\nEXTRA STYLE RULES:\n${ctx.config.postInstructions}` : "",
    ].join("\n");

    const body = await draftPostBody(prompt, { clientAccountId: ctx.config.clientAccountId });
    return { body, angle, suggestedCta: null };
  },
};
