"use server";

import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { clientHasFeature } from "@/lib/agencies/features";
import { clientWrittenReplyWhere, toVoiceExample } from "@/lib/gbp/voice-examples";
import { learnVoice } from "@/lib/gbp/voice-learner";

const LEARN_MIN = 5;
const LEARN_MAX = 40;
const LEARN_NEGATIVE_MAX = 10;

const SELECT = { reviewId: true, starRating: true, comment: true, ownerReplyComment: true } as const;

/**
 * Learn the client's reply voice from replies they wrote on Google themselves
 * (never MagnetOS-posted ones). Returns suggested Reply voice fields; nothing is
 * saved here — the team reviews them in Settings and clicks Save.
 */
export async function learnGbpReplyVoice(
  clientAccountId: string
): Promise<{ signature: string | null; replyInstructions: string; sampleSize: number } | { error: string }> {
  await requireAdminOrManager();
  if (!(await clientHasFeature(clientAccountId, "tool:gbp"))) {
    return { error: "GBP isn't turned on for this client's agency" };
  }

  const base = clientWrittenReplyWhere(clientAccountId);
  // Negatives first so complaint handling is represented even on mostly-5★ profiles.
  const negative = await prisma.gbpReviewRecord.findMany({
    where: { ...base, starRating: { lte: 3 } },
    orderBy: { reviewCreateTime: "desc" },
    take: LEARN_NEGATIVE_MAX,
    select: SELECT,
  });
  const positive = await prisma.gbpReviewRecord.findMany({
    where: { ...base, starRating: { gte: 4 } },
    orderBy: { reviewCreateTime: "desc" },
    take: LEARN_MAX - negative.length,
    select: SELECT,
  });
  const examples = [...negative, ...positive].map(toVoiceExample);

  if (examples.length < LEARN_MIN) {
    return {
      error: `Found ${examples.length} replies written by the client. Need at least ${LEARN_MIN} to learn a voice.`,
    };
  }

  const learned = await learnVoice(examples);
  if (!learned) return { error: "Couldn't learn a voice. Try again." };
  return { signature: learned.signature, replyInstructions: learned.rules, sampleSize: examples.length };
}
