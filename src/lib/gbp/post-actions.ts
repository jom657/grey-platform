import { locationUsableByClient } from "@/lib/agencies/google";
import { featureBlockFor } from "@/lib/agencies/features";
import prisma from "@/lib/prisma";
import { isGbpConfigured } from "@/lib/gbp/oauth";
import { createLocalPost } from "@/lib/gbp/api";
import { getPostProvider } from "@/lib/gbp/content";
import { pickPostImage } from "@/lib/gbp/media";
import { getClientGbpLocationNames } from "@/lib/gbp/linkage";
import { GBP_LOCATION_GONE, pickGbpLocationName } from "@/lib/gbp/location-pick";
import type { GbpDb } from "@/lib/gbp/config";

export type ActionResult = { ok: true } | { ok: false; error: string };

const NOT_FOUND: ActionResult = { ok: false, error: "Not found" };
const ALREADY: ActionResult = { ok: false, error: "Already handled" };
/** A post still open for edits: waiting for approval, or failed and not yet replaced. */
const OPEN_STATES: ("QUEUED" | "FAILED")[] = ["QUEUED", "FAILED"];
/** A post that hasn't gone out yet: the open states plus SCHEDULED. Discard and an image change take these. */
export const DISCARDABLE_STATES: ("QUEUED" | "FAILED" | "SCHEDULED")[] = [...OPEN_STATES, "SCHEDULED"];

export const NO_GBP_LOCATION = "No Business Profile location is linked to this client.";
export const LOCATION_UNLINKED = "This location isn't linked to the client's agency any more";

/** Load a post through `db` (a tenant db only sees its agency's) and check `tool:gbp`. */
async function loadPost(db: GbpDb, postId: string) {
  const post = await db.gbpPost.findFirst({ where: { id: postId } });
  if (!post) return { post: null, error: NOT_FOUND };
  const blocked = await featureBlockFor(post.clientAccountId, ["tool:gbp"], "Business Profile");
  if (blocked) return { post: null, error: { ok: false, error: blocked } as ActionResult };
  return { post, error: null };
}

/**
 * Approve a QUEUED post. With a future `scheduledFor` it is claimed QUEUED → SCHEDULED (the
 * scheduled-posts job publishes it) and Google isn't called. Otherwise it is claimed QUEUED →
 * PUBLISHED and published now. Both claims are atomic, so overlapping approvals (or an auto-tick)
 * can't double-publish; a Google failure on approve reverts to QUEUED. The checks before the claim
 * take a while, so the post can be edited meanwhile: Google gets the row the claim returns, never the
 * one loaded first, and the claim only wins while the schedule is still the one it was decided on.
 */
export async function approveGbpPostWith(db: GbpDb, postId: string, userId: string): Promise<ActionResult> {
  const loaded = await loadPost(db, postId);
  if (loaded.error) return loaded.error;
  const post = loaded.post;
  if (!(await isGbpConfigured({ clientAccountId: post.clientAccountId }))) return { ok: false, error: "GBP is not configured" };
  if (post.status !== "QUEUED") return { ok: false, error: "Already handled" };
  if (!(await locationUsableByClient(post.clientAccountId, post.locationName))) {
    return { ok: false, error: LOCATION_UNLINKED };
  }

  const now = new Date();
  const where = { id: postId, status: "QUEUED", scheduledFor: post.scheduledFor ?? null };
  if (post.scheduledFor && new Date(post.scheduledFor).getTime() > now.getTime()) {
    const claim = await db.gbpPost.updateMany({
      where,
      data: { status: "SCHEDULED", publishedByUserId: userId },
    });
    return claim.count === 1 ? { ok: true } : ALREADY;
  }

  const [claimed] = await db.gbpPost.updateManyAndReturn({
    where,
    data: { status: "PUBLISHED", publishedByUserId: userId, publishedAt: now },
  });
  if (!claimed) return ALREADY;
  return publishClaimedGbpPost(db, claimed, { onFail: "QUEUED" });
}

/**
 * Publish a post already claimed PUBLISHED; pass the row the claim returned, not an earlier copy.
 * On a Google failure, `onFail` decides where it goes:
 * QUEUED (an approval; it can be approved again) or FAILED (a scheduled or automatic post; never back to
 * SCHEDULED, so the scheduled-posts job can't loop on it). Only the Google call can revert the claim:
 * once Google has the post, a failed bookkeeping write leaves it PUBLISHED, so it is never posted twice.
 */
export async function publishClaimedGbpPost(
  db: GbpDb,
  post: { id: string; locationName: string; body: string; ctaType: string | null; ctaUrl: string | null; imageUrl: string | null },
  opts: { onFail: "QUEUED" | "FAILED"; auto?: boolean },
): Promise<ActionResult> {
  let name: string;
  try {
    name = await createLocalPost(post.locationName, {
      summary: post.body,
      cta: post.ctaUrl ? { actionType: post.ctaType ?? "LEARN_MORE", url: post.ctaUrl } : null,
      mediaSourceUrl: post.imageUrl,
    });
  } catch (e) {
    const error = e instanceof Error ? e.message : "Publish failed";
    await db.gbpPost.update({
      where: { id: post.id },
      data:
        opts.onFail === "QUEUED"
          ? { status: "QUEUED", publishedByUserId: null, publishedAt: null, error }
          : { status: "FAILED", publishedAt: null, error },
    });
    return { ok: false, error };
  }
  await db.gbpPost.update({
    where: { id: post.id },
    data: { googlePostName: name, error: null, ...(opts.auto ? { autoPublished: true } : {}) },
  });
  return { ok: true };
}

/**
 * Create a QUEUED post from an approved agent action (or any caller with its own copy). The client is
 * proven through `db` first (a tenant db can't see another agency's client), then `tool:gbp`, then the
 * client's first linked location. Approve it with `approveGbpPostWith`.
 */
export async function createGbpPostFromPayloadWith(
  db: GbpDb,
  clientAccountId: string,
  input: {
    body: string;
    ctaType?: string | null;
    ctaUrl?: string | null;
    image?: { driveFileId: string; publicUrl: string } | null;
    scheduledFor?: Date | null;
    /** One of the client's linked locations (the id after `/locations/`); none posts to the first. */
    locationId?: string | null;
  },
): Promise<{ ok: true; postId: string } | { ok: false; error: string }> {
  const visible = await db.clientAccount.findFirst({ where: { id: clientAccountId }, select: { id: true } });
  if (!visible) return { ok: false, error: "Not found" };
  const blocked = await featureBlockFor(clientAccountId, ["tool:gbp"], "Business Profile");
  if (blocked) return { ok: false, error: blocked };
  const locationName = pickGbpLocationName(await getClientGbpLocationNames(clientAccountId), input.locationId);
  if (!locationName) return { ok: false, error: input.locationId ? GBP_LOCATION_GONE : NO_GBP_LOCATION };
  const image = input.image ?? null;
  const created = await db.gbpPost.create({
    data: {
      clientAccountId,
      locationName,
      status: "QUEUED",
      body: input.body,
      contentStrategy: "AGENT",
      ctaType: input.ctaType ?? null,
      ctaUrl: input.ctaUrl ?? null,
      imageDriveFileId: image?.driveFileId ?? null,
      imageUrl: image?.publicUrl ?? null,
      imageSource: image ? "AGENT" : null,
      scheduledFor: input.scheduledFor ?? null,
    },
    select: { id: true },
  });
  return { ok: true, postId: created.id };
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

/**
 * Discard a queued (or failed) post so it leaves the approval queue, or cancel a SCHEDULED one before
 * it goes out. A published one is "Already handled".
 */
export async function discardGbpPostWith(db: GbpDb, postId: string): Promise<ActionResult> {
  const loaded = await loadPost(db, postId);
  if (loaded.error) return loaded.error;
  const claim = await db.gbpPost.updateMany({ where: { id: postId, status: { in: DISCARDABLE_STATES } }, data: { status: "DISCARDED" } });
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
