import { locationUsableByClient } from "@/lib/agencies/google";
import { featureBlockFor } from "@/lib/agencies/features";
import prisma from "@/lib/prisma";
import { isGbpConfigured } from "@/lib/gbp/oauth";
import { createLocalPost } from "@/lib/gbp/api";
import { getPostProvider } from "@/lib/gbp/content";
import { pickPostImage } from "@/lib/gbp/media";
import type { GbpDb } from "@/lib/gbp/config";

export type ActionResult = { ok: true } | { ok: false; error: string };

const NOT_FOUND: ActionResult = { ok: false, error: "Not found" };
const ALREADY: ActionResult = { ok: false, error: "Already handled" };
/** A post still open for edits: waiting for approval, or failed and not yet replaced. */
const OPEN_STATES: ("QUEUED" | "FAILED")[] = ["QUEUED", "FAILED"];

/** Load a post through `db` (a tenant db only sees its agency's) and check `tool:gbp`. */
async function loadPost(db: GbpDb, postId: string) {
  const post = await db.gbpPost.findFirst({ where: { id: postId } });
  if (!post) return { post: null, error: NOT_FOUND };
  const blocked = await featureBlockFor(post.clientAccountId, ["tool:gbp"], "Business Profile");
  if (blocked) return { post: null, error: { ok: false, error: blocked } as ActionResult };
  return { post, error: null };
}

/**
 * Approve + publish a QUEUED post. Atomic status claim so overlapping approvals
 * (or an auto-tick) can't double-publish; reverts to QUEUED on a Google failure.
 */
export async function approveGbpPostWith(db: GbpDb, postId: string, userId: string): Promise<ActionResult> {
  const loaded = await loadPost(db, postId);
  if (loaded.error) return loaded.error;
  const post = loaded.post;
  if (!(await isGbpConfigured({ clientAccountId: post.clientAccountId }))) return { ok: false, error: "GBP is not configured" };
  if (post.status !== "QUEUED") return { ok: false, error: "Already handled" };
  if (!(await locationUsableByClient(post.clientAccountId, post.locationName))) {
    return { ok: false, error: "This location isn't linked to the client's agency any more" };
  }

  const claim = await db.gbpPost.updateMany({
    where: { id: postId, status: "QUEUED" },
    data: { status: "PUBLISHED", publishedByUserId: userId, publishedAt: new Date() },
  });
  if (claim.count !== 1) return { ok: false, error: "Already handled" };

  try {
    const name = await createLocalPost(post.locationName, {
      summary: post.body,
      cta: post.ctaUrl ? { actionType: post.ctaType ?? "LEARN_MORE", url: post.ctaUrl } : null,
      mediaSourceUrl: post.imageUrl,
    });
    await db.gbpPost.update({ where: { id: postId }, data: { googlePostName: name, error: null } });
    return { ok: true };
  } catch (e) {
    const error = e instanceof Error ? e.message : "Publish failed";
    await db.gbpPost.update({
      where: { id: postId },
      data: { status: "QUEUED", publishedByUserId: null, publishedAt: null, error },
    });
    return { ok: false, error };
  }
}

/** Edit a queued post's copy / CTA before approval. Atomic: a post that left the queue is "Already handled". */
export async function editGbpPostWith(
  db: GbpDb,
  postId: string,
  patch: { body?: string; ctaType?: string | null; ctaUrl?: string | null },
): Promise<ActionResult> {
  const loaded = await loadPost(db, postId);
  if (loaded.error) return loaded.error;
  const data: Record<string, unknown> = {};
  if (patch.body !== undefined) data.body = patch.body;
  if (patch.ctaType !== undefined) data.ctaType = patch.ctaType;
  if (patch.ctaUrl !== undefined) data.ctaUrl = patch.ctaUrl;
  const claim = await db.gbpPost.updateMany({ where: { id: postId, status: "QUEUED" }, data });
  return claim.count === 1 ? { ok: true } : ALREADY;
}

/** Discard a queued (or failed) post so it leaves the approval queue. A published one is "Already handled". */
export async function discardGbpPostWith(db: GbpDb, postId: string): Promise<ActionResult> {
  const loaded = await loadPost(db, postId);
  if (loaded.error) return loaded.error;
  const claim = await db.gbpPost.updateMany({ where: { id: postId, status: { in: OPEN_STATES } }, data: { status: "DISCARDED" } });
  return claim.count === 1 ? { ok: true } : ALREADY;
}

/**
 * Re-run the client's content provider to replace a queued (or failed) post's copy. The write is
 * conditional on the post still being open, so one published during the LLM call is never overwritten.
 */
export async function regenerateGbpPostWith(db: GbpDb, postId: string): Promise<ActionResult> {
  const loaded = await loadPost(db, postId);
  if (loaded.error) return loaded.error;
  const post = loaded.post;
  if (!OPEN_STATES.includes(post.status)) return ALREADY;
  const config = await db.gbpAutomationConfig.findFirst({ where: { clientAccountId: post.clientAccountId } });
  if (!config) return { ok: false, error: "No GBP config for this client" };
  // Read only, after the post is proven visible to this db.
  const account = await prisma.clientAccount.findUnique({
    where: { id: post.clientAccountId },
    select: { aiContext: true },
  });
  try {
    const draft = await getPostProvider(config.postContentStrategy).generate({
      config,
      businessInfo: account?.aiContext ?? null,
      services: null,
    });
    // If the post has no image yet, try to grab one now (e.g. the team just
    // added photos to the Drive folder) so it can be published.
    const image = post.imageUrl ? null : await pickPostImage(config);
    const claim = await db.gbpPost.updateMany({
      where: { id: postId, status: { in: OPEN_STATES } },
      data: {
        body: draft.body,
        angle: draft.angle,
        status: "QUEUED",
        error: null,
        ...(image ? { imageUrl: image.publicUrl, imageDriveFileId: image.driveFileId, imageSource: "DRIVE" } : {}),
      },
    });
    return claim.count === 1 ? { ok: true } : ALREADY;
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Regenerate failed" };
  }
}
