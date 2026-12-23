"use server";

import { featureBlockFor } from "@/lib/agencies/features";
import { revalidatePath } from "next/cache";
import type { GbpPostState } from "@prisma/client";
import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { isGbpConfigured } from "@/lib/gbp/oauth";
import { uploadMedia } from "@/lib/gbp/api";
import {
  DISCARDABLE_STATES,
  approveGbpPostWith,
  editGbpPostWith,
  discardGbpPostWith,
  regenerateGbpPostWith,
  type ActionResult,
} from "@/lib/gbp/post-actions";
import { getClientGbpLocationNames } from "@/lib/gbp/linkage";

const GBP_PATH = "/tools/gbp";

/** List a client's posts, newest first, optionally filtered by status. */
export async function listGbpPosts(clientAccountId: string, status?: GbpPostState) {
  await requireAdminOrManager();
  return prisma.gbpPost.findMany({
    where: { clientAccountId, ...(status ? { status } : {}) },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
}

/** Approve + publish a QUEUED post (see `approveGbpPostWith`). */
export async function approveGbpPost(postId: string): Promise<ActionResult> {
  const { userId } = await requireAdminOrManager();
  const res = await approveGbpPostWith(prisma, postId, userId);
  revalidatePath(GBP_PATH);
  return res;
}

/** Edit a queued post's copy / CTA before approval. */
export async function editGbpPost(
  postId: string,
  patch: { body?: string; ctaType?: string | null; ctaUrl?: string | null }
): Promise<ActionResult> {
  await requireAdminOrManager();
  const res = await editGbpPostWith(prisma, postId, patch);
  revalidatePath(GBP_PATH);
  return res;
}

/** Discard a queued (or failed) post so it leaves the approval queue. */
export async function discardGbpPost(postId: string): Promise<ActionResult> {
  await requireAdminOrManager();
  const res = await discardGbpPostWith(prisma, postId);
  revalidatePath(GBP_PATH);
  return res;
}

/** Re-run the client's content provider to replace a queued post's copy. */
export async function regenerateGbpPost(postId: string): Promise<ActionResult> {
  await requireAdminOrManager();
  const res = await regenerateGbpPostWith(prisma, postId);
  revalidatePath(GBP_PATH);
  return res;
}

/** Manually attach an image (already in Drive, anyone-viewable) to a post that hasn't gone out yet. */
export async function attachGbpPostImage(
  postId: string,
  image: { driveFileId?: string | null; publicUrl: string }
): Promise<ActionResult> {
  await requireAdminOrManager();
  const post = await prisma.gbpPost.findUnique({ where: { id: postId }, select: { clientAccountId: true } });
  if (!post) return { ok: false, error: "Not found" };
  const blocked = await featureBlockFor(post.clientAccountId, ["tool:gbp"], "Business Profile");
  if (blocked) return { ok: false, error: blocked };
  const claim = await prisma.gbpPost.updateMany({
    where: { id: postId, status: { in: DISCARDABLE_STATES } },
    data: { imageUrl: image.publicUrl, imageDriveFileId: image.driveFileId ?? null, imageSource: "MANUAL" },
  });
  revalidatePath(GBP_PATH);
  return claim.count === 1 ? { ok: true } : { ok: false, error: "Already handled" };
}

/** Standalone: push already-public Drive photos straight to a client's gallery. */
export async function pushPhotosToGallery(
  clientAccountId: string,
  publicUrls: string[]
): Promise<{ ok: true; uploaded: number } | { ok: false; error: string }> {
  await requireAdminOrManager();
  if (!(await isGbpConfigured({ clientAccountId }))) return { ok: false, error: "GBP is not configured" };
  const locations = await getClientGbpLocationNames(clientAccountId);
  if (locations.length === 0) return { ok: false, error: "No GBP location linked to this client" };
  const locationName = locations[0];
  let uploaded = 0;
  for (const url of publicUrls) {
    try {
      await uploadMedia(locationName, url);
      uploaded++;
    } catch (e) {
      console.error("[gbp-posts] gallery upload failed:", e instanceof Error ? e.message : e);
    }
  }
  revalidatePath(GBP_PATH);
  return { ok: true, uploaded };
}
