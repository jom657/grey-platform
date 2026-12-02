"use server";

import { locationUsableByClient } from "@/lib/agencies/google";
import { revalidatePath } from "next/cache";
import type { GbpPostState } from "@prisma/client";
import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { isGbpConfigured } from "@/lib/gbp/oauth";
import { createLocalPost, uploadMedia } from "@/lib/gbp/api";
import { getPostProvider } from "@/lib/gbp/content";
import { pickPostImage } from "@/lib/gbp/media";
import { getClientGbpLocationNames } from "@/lib/gbp/linkage";

const GBP_PATH = "/tools/gbp";

type ActionResult = { ok: true } | { ok: false; error: string };

/** List a client's posts, newest first, optionally filtered by status. */
export async function listGbpPosts(clientAccountId: string, status?: GbpPostState) {
  await requireAdminOrManager();
  return prisma.gbpPost.findMany({
    where: { clientAccountId, ...(status ? { status } : {}) },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
}

/**
 * Approve + publish a QUEUED post. Atomic status claim so overlapping approvals
 * (or an auto-tick) can't double-publish; reverts to QUEUED on a Google failure.
 */
export async function approveGbpPost(postId: string): Promise<ActionResult> {
  const { userId } = await requireAdminOrManager();
  const post = await prisma.gbpPost.findUnique({ where: { id: postId } });
  if (!post) return { ok: false, error: "Post not found" };
  if (!(await isGbpConfigured({ clientAccountId: post.clientAccountId }))) return { ok: false, error: "GBP is not configured" };
  if (post.status !== "QUEUED") return { ok: false, error: "Post is not awaiting approval" };
  if (!(await locationUsableByClient(post.clientAccountId, post.locationName))) {
    return { ok: false, error: "This location isn't linked to the client's agency any more" };
  }

  const claim = await prisma.gbpPost.updateMany({
    where: { id: postId, status: "QUEUED" },
    data: { status: "PUBLISHED", publishedByUserId: userId, publishedAt: new Date() },
  });
  if (claim.count !== 1) return { ok: false, error: "Post already handled" };

  try {
    const name = await createLocalPost(post.locationName, {
      summary: post.body,
      cta: post.ctaUrl ? { actionType: post.ctaType ?? "LEARN_MORE", url: post.ctaUrl } : null,
      mediaSourceUrl: post.imageUrl,
    });
    await prisma.gbpPost.update({ where: { id: postId }, data: { googlePostName: name, error: null } });
    revalidatePath(GBP_PATH);
    return { ok: true };
  } catch (e) {
    const error = e instanceof Error ? e.message : "Publish failed";
    await prisma.gbpPost.update({
      where: { id: postId },
      data: { status: "QUEUED", publishedByUserId: null, publishedAt: null, error },
    });
    return { ok: false, error };
  }
}

/** Edit a queued post's copy / CTA before approval. */
export async function editGbpPost(
  postId: string,
  patch: { body?: string; ctaType?: string | null; ctaUrl?: string | null }
): Promise<ActionResult> {
  await requireAdminOrManager();
  const data: Record<string, unknown> = {};
  if (patch.body !== undefined) data.body = patch.body;
  if (patch.ctaType !== undefined) data.ctaType = patch.ctaType;
  if (patch.ctaUrl !== undefined) data.ctaUrl = patch.ctaUrl;
  await prisma.gbpPost.update({ where: { id: postId }, data });
  revalidatePath(GBP_PATH);
  return { ok: true };
}

/** Discard a queued (or failed) post so it leaves the approval queue. */
export async function discardGbpPost(postId: string): Promise<ActionResult> {
  await requireAdminOrManager();
  await prisma.gbpPost.update({ where: { id: postId }, data: { status: "DISCARDED" } });
  revalidatePath(GBP_PATH);
  return { ok: true };
}

/** Re-run the client's content provider to replace a queued post's copy. */
export async function regenerateGbpPost(postId: string): Promise<ActionResult> {
  await requireAdminOrManager();
  const post = await prisma.gbpPost.findUnique({ where: { id: postId } });
  if (!post) return { ok: false, error: "Post not found" };
  const config = await prisma.gbpAutomationConfig.findUnique({ where: { clientAccountId: post.clientAccountId } });
  if (!config) return { ok: false, error: "No GBP config for this client" };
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
    await prisma.gbpPost.update({
      where: { id: postId },
      data: {
        body: draft.body,
        angle: draft.angle,
        status: "QUEUED",
        error: null,
        ...(image ? { imageUrl: image.publicUrl, imageDriveFileId: image.driveFileId, imageSource: "DRIVE" } : {}),
      },
    });
    revalidatePath(GBP_PATH);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Regenerate failed" };
  }
}

/** Manually attach an image (already in Drive, anyone-viewable) to a queued post. */
export async function attachGbpPostImage(
  postId: string,
  image: { driveFileId?: string | null; publicUrl: string }
): Promise<ActionResult> {
  await requireAdminOrManager();
  await prisma.gbpPost.update({
    where: { id: postId },
    data: { imageUrl: image.publicUrl, imageDriveFileId: image.driveFileId ?? null, imageSource: "MANUAL" },
  });
  revalidatePath(GBP_PATH);
  return { ok: true };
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
