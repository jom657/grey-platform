// The scheduled-posts job's social half (W3 Task 9). Team scheduler code on raw prisma, like
// tickGbpPosts / publishDueGbpPosts (preflight G2); never import it from portal code. The publish body
// is the same one approvals use (`publishClaimedSocialPost` in social-posts.ts).
import prisma from "@/lib/prisma";
import { featureBlockFor } from "@/lib/agencies/features";
import { publishClaimedSocialPost } from "./social-posts";

const DUE_BATCH = 50;

/** Why a due post can't go out any more, or null. The same checks as approving it (preflight D8). */
async function duePostBlock(post: { clientAccountId: string }): Promise<string | null> {
  if (await featureBlockFor(post.clientAccountId, ["tool:content"], "Content")) return "Content is off for this agency.";
  const client = await prisma.clientAccount.findUnique({ where: { id: post.clientAccountId }, select: { status: true } });
  if (client?.status !== "ACTIVE") return "This client is cancelled, so nothing can run for it.";
  return null;
}

/**
 * SCHEDULED platform-route posts whose time has come, oldest first, at most 50 per tick. Each is
 * re-checked (feature, client ACTIVE), claimed SCHEDULED → PUBLISHING, then posted to its channels. A
 * failed check leaves it FAILED with the reason, never SCHEDULED again, so it can't loop; HighLevel
 * posts are scheduled by HighLevel itself and are skipped.
 */
export async function publishDueClientSocialPosts(now: Date = new Date()): Promise<{ published: number; failed: number }> {
  const due = await prisma.clientSocialPost.findMany({
    where: { status: "SCHEDULED", via: "PLATFORM", scheduledFor: { lte: now } },
    orderBy: { scheduledFor: "asc" },
    take: DUE_BATCH,
  });
  let published = 0;
  let failed = 0;
  for (const post of due) {
    try {
      const block = await duePostBlock(post);
      if (block) {
        const res = await prisma.clientSocialPost.updateMany({ where: { id: post.id, status: "SCHEDULED" }, data: { status: "FAILED", error: block } });
        if (res.count === 1) failed++;
        continue;
      }
      const claim = await prisma.clientSocialPost.updateMany({ where: { id: post.id, status: "SCHEDULED" }, data: { status: "PUBLISHING", error: null } });
      if (claim.count !== 1) continue; // cancelled or taken by another tick
      const res = await publishClaimedSocialPost(prisma, post, now);
      if (res.ok) published++;
      else failed++;
    } catch (err) {
      console.error(`[social-posts] scheduled post ${post.id} failed:`, err instanceof Error ? err.message : err);
    }
  }
  return { published, failed };
}
