"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { isGbpConfigured } from "@/lib/gbp/oauth";
import { listLocations, listReviews, replyToReview, deleteReply } from "@/lib/gbp/api";
import { draftReviewReply } from "@/lib/gbp/reply-drafter";
import { getOrCreateGbpConfig, pickGbpConfigPatch, type GbpConfigInput } from "@/lib/gbp/config";
import type { GbpLocation, GbpReview } from "@/lib/gbp/types";

const GBP_PATH = "/tools/gbp";

export async function getGbpConfigured(): Promise<boolean> {
  await requireAdminOrManager();
  return isGbpConfigured();
}

export async function listGbpLocations(): Promise<GbpLocation[]> {
  await requireAdminOrManager();
  if (!isGbpConfigured()) return [];
  return listLocations();
}

export async function listGbpReviews(locationName: string): Promise<GbpReview[]> {
  await requireAdminOrManager();
  if (!isGbpConfigured()) return [];
  return listReviews(locationName);
}

/** Draft an AI reply for one review (no write). */
export async function draftGbpReply(
  locationName: string,
  reviewId: string
): Promise<{ text: string } | { error: string }> {
  await requireAdminOrManager();
  if (!isGbpConfigured()) return { error: "GBP is not configured" };
  try {
    const reviews = await listReviews(locationName);
    const review = reviews.find((r) => r.reviewId === reviewId);
    if (!review) return { error: "Review not found" };
    const text = await draftReviewReply(review, null);
    return { text };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Draft failed" };
  }
}

/** Post (create or overwrite) the owner reply to a review. */
export async function postGbpReply(
  locationName: string,
  reviewId: string,
  text: string
): Promise<{ ok: true } | { error: string }> {
  await requireAdminOrManager();
  if (!isGbpConfigured()) return { error: "GBP is not configured" };
  const body = text.trim();
  if (!body) return { error: "Reply text is required" };
  try {
    await replyToReview(locationName, reviewId, body);
    revalidatePath(GBP_PATH);
    return { ok: true };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Failed to post reply" };
  }
}

/** Delete the owner reply on a review. */
export async function deleteGbpReply(
  locationName: string,
  reviewId: string
): Promise<{ ok: true } | { error: string }> {
  await requireAdminOrManager();
  if (!isGbpConfigured()) return { error: "GBP is not configured" };
  try {
    await deleteReply(locationName, reviewId);
    revalidatePath(GBP_PATH);
    return { ok: true };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Failed to delete reply" };
  }
}

// ---------------------------------------------------------------------------
// Per-client automation config (GbpAutomationConfig). All toggles default off.
// ---------------------------------------------------------------------------

/** Load (or lazily create) the per-client GBP automation config. */
export async function getGbpConfig(clientAccountId: string) {
  await requireAdminOrManager();
  return getOrCreateGbpConfig(clientAccountId);
}

/** Update whitelisted config fields for one client. */
export async function updateGbpConfig(clientAccountId: string, patch: Partial<GbpConfigInput>) {
  await requireAdminOrManager();
  await getOrCreateGbpConfig(clientAccountId); // ensure the row exists
  const { notifyWhatsapp, ...rest } = pickGbpConfigPatch(patch);
  const data: Prisma.GbpAutomationConfigUpdateInput = { ...rest };
  if (notifyWhatsapp !== undefined) {
    // A nullable Json column needs Prisma.JsonNull to clear, not raw null.
    data.notifyWhatsapp = notifyWhatsapp === null ? Prisma.JsonNull : notifyWhatsapp;
  }
  const cfg = await prisma.gbpAutomationConfig.update({ where: { clientAccountId }, data });
  revalidatePath(GBP_PATH);
  return cfg;
}
