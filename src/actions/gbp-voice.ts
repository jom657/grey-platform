"use server";

import { requireAdminOrManager } from "@/lib/agents/auth";
import { clientHasFeature } from "@/lib/agencies/features";
import { collectLearnExamples, LEARN_MIN } from "@/lib/gbp/voice-examples";
import { learnVoice } from "@/lib/gbp/voice-learner";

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

  const examples = await collectLearnExamples(clientAccountId);
  if (examples.length < LEARN_MIN) {
    return {
      error: `Found ${examples.length} replies written by the client. Need at least ${LEARN_MIN} to learn a voice.`,
    };
  }

  const learned = await learnVoice(examples, { clientAccountId });
  if (!learned) return { error: "Couldn't learn a voice. Try again." };
  return { signature: learned.signature, replyInstructions: learned.rules, sampleSize: examples.length };
}
