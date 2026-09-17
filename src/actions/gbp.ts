"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { isGbpConfigured } from "@/lib/gbp/oauth";
import { listLocations, listReviews, replyToReview, deleteReply } from "@/lib/gbp/api";
import { draftReviewReply } from "@/lib/gbp/reply-drafter";
import { getOrCreateGbpConfig, pickGbpConfigPatch, type GbpConfigInput } from "@/lib/gbp/config";
import {
  listGbpLinks,
  linkGbpLocation,
  unlinkGbpLocation,
  suggestLocationMatches,
} from "@/lib/gbp/mapping";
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
// Overview table rows (one per active client) + master enable toggle.
// ---------------------------------------------------------------------------

export type GbpClientRow = {
  clientAccountId: string;
  businessName: string;
  projectName: string | null;
  locationCount: number;
  enabled: boolean;
  monitorEnabled: boolean;
  replyMode: "MANUAL" | "AUTO_DRAFT" | "AUTO_POST";
  hasConfig: boolean;
};

/** One row per active client for the GBP Automation overview table. */
export async function listGbpClientRows(): Promise<GbpClientRow[]> {
  await requireAdminOrManager();
  const clients = await prisma.clientAccount.findMany({
    where: { status: "ACTIVE" },
    select: {
      id: true,
      businessName: true,
      project: { select: { name: true } },
      gbpConfig: { select: { enabled: true, monitorEnabled: true, replyMode: true } },
      _count: { select: { gbpLocationLinks: true } },
    },
    orderBy: { businessName: "asc" },
  });
  return clients.map((c) => ({
    clientAccountId: c.id,
    businessName: c.businessName,
    projectName: c.project?.name ?? null,
    locationCount: c._count.gbpLocationLinks,
    enabled: c.gbpConfig?.enabled ?? false,
    monitorEnabled: c.gbpConfig?.monitorEnabled ?? false,
    replyMode: c.gbpConfig?.replyMode ?? "MANUAL",
    hasConfig: !!c.gbpConfig,
  }));
}

/** Flip the master automation switch for one client (lazily creates config). */
export async function toggleGbpAutomation(clientAccountId: string, enabled: boolean) {
  await requireAdminOrManager();
  await getOrCreateGbpConfig(clientAccountId);
  const cfg = await prisma.gbpAutomationConfig.update({ where: { clientAccountId }, data: { enabled } });
  revalidatePath(GBP_PATH);
  return { ok: true as const, enabled: cfg.enabled };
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

// ---------------------------------------------------------------------------
// Client <-> location mapping (GbpLocationLink).
// ---------------------------------------------------------------------------

/** All existing location links. */
export async function listGbpLinksAction() {
  await requireAdminOrManager();
  return listGbpLinks();
}

/** Locations from GBP that aren't linked to any client yet. */
export async function listUnlinkedGbpLocations(): Promise<GbpLocation[]> {
  await requireAdminOrManager();
  if (!isGbpConfigured()) return [];
  const [all, links] = await Promise.all([listLocations(), listGbpLinks()]);
  const linked = new Set(links.map((l) => l.locationName));
  return all.filter((l) => !linked.has(l.name));
}

export async function linkGbpLocationAction(
  locationName: string,
  clientAccountId: string,
  title: string | null,
  address: string | null
) {
  await requireAdminOrManager();
  const link = await linkGbpLocation(locationName, clientAccountId, title, address);
  revalidatePath(GBP_PATH);
  return link;
}

export async function unlinkGbpLocationAction(locationName: string) {
  await requireAdminOrManager();
  await unlinkGbpLocation(locationName);
  revalidatePath(GBP_PATH);
  return { ok: true as const };
}

/** Suggest client links for currently-unlinked locations (fuzzy name match). */
export async function suggestGbpMatches() {
  await requireAdminOrManager();
  if (!isGbpConfigured()) return [];
  const [unlinked, clients] = await Promise.all([
    listUnlinkedGbpLocations(),
    prisma.clientAccount.findMany({
      where: { status: "ACTIVE" },
      select: { id: true, businessName: true },
    }),
  ]);
  return suggestLocationMatches(unlinked, clients);
}

// ---------------------------------------------------------------------------
// Persisted reviews (GbpReviewRecord) — list + draft/post/delete queue.
// ---------------------------------------------------------------------------

/** Sync a client's reviews from Google into the DB, then return them. */
export async function syncGbpClientAction(clientAccountId: string) {
  await requireAdminOrManager();
  if (!isGbpConfigured()) return { synced: 0, created: 0 };
  const { syncGbpReviewsForClient } = await import("@/lib/gbp/sync");
  const res = await syncGbpReviewsForClient(clientAccountId);
  revalidatePath(GBP_PATH);
  return res;
}

/** Sync reviews for every client that has at least one linked location. */
export async function syncAllGbpClients(): Promise<{ clients: number; synced: number; created: number }> {
  await requireAdminOrManager();
  if (!isGbpConfigured()) return { clients: 0, synced: 0, created: 0 };
  const { syncGbpReviewsForClient } = await import("@/lib/gbp/sync");
  const groups = await prisma.gbpLocationLink.findMany({
    select: { clientAccountId: true },
    distinct: ["clientAccountId"],
  });
  let synced = 0;
  let created = 0;
  for (const { clientAccountId } of groups) {
    try {
      const r = await syncGbpReviewsForClient(clientAccountId);
      synced += r.synced;
      created += r.created;
    } catch (e) {
      console.error(`[gbp] sync-all failed for ${clientAccountId}:`, e instanceof Error ? e.message : e);
    }
  }
  revalidatePath(GBP_PATH);
  return { clients: groups.length, synced, created };
}

/** List persisted review records for a client (newest first). */
export async function listGbpRecords(clientAccountId: string) {
  await requireAdminOrManager();
  return prisma.gbpReviewRecord.findMany({
    where: { clientAccountId },
    orderBy: { reviewCreateTime: "desc" },
  });
}

/** Rebuild a GbpReview shape from a stored record (for the drafter). */
function recordToReview(rec: {
  reviewId: string;
  locationName: string;
  reviewer: string;
  starRating: number;
  comment: string | null;
  reviewCreateTime: Date | null;
}): GbpReview {
  return {
    reviewId: rec.reviewId,
    name: rec.locationName,
    reviewer: rec.reviewer,
    starRating: rec.starRating,
    comment: rec.comment ?? "",
    createTime: rec.reviewCreateTime?.toISOString() ?? "",
    reply: null,
  };
}

/** Draft an AI reply for a stored review and queue it (replyState=DRAFTED). */
export async function draftGbpReplyForRecord(
  reviewId: string
): Promise<{ text: string } | { error: string }> {
  await requireAdminOrManager();
  if (!isGbpConfigured()) return { error: "GBP is not configured" };
  const rec = await prisma.gbpReviewRecord.findUnique({ where: { reviewId } });
  if (!rec) return { error: "Review not found" };
  const [cfg, account] = await Promise.all([
    getOrCreateGbpConfig(rec.clientAccountId),
    prisma.clientAccount.findUnique({
      where: { id: rec.clientAccountId },
      select: { aiContext: true },
    }),
  ]);
  try {
    const text = await draftReviewReply(recordToReview(rec), {
      businessInfo: account?.aiContext ?? null,
      signature: cfg.signature,
      replyInstructions: cfg.replyInstructions,
    });
    await prisma.gbpReviewRecord.update({
      where: { reviewId },
      data: { draftText: text, replyState: "DRAFTED", draftedAt: new Date() },
    });
    revalidatePath(GBP_PATH);
    return { text };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Draft failed" };
  }
}

/** Post a reply for a stored review to Google, then mark it POSTED. */
export async function postGbpReplyForRecord(
  reviewId: string,
  text: string
): Promise<{ ok: true } | { error: string }> {
  const { userId } = await requireAdminOrManager();
  if (!isGbpConfigured()) return { error: "GBP is not configured" };
  const body = text.trim();
  if (!body) return { error: "Reply text is required" };
  const rec = await prisma.gbpReviewRecord.findUnique({ where: { reviewId } });
  if (!rec) return { error: "Review not found" };
  try {
    await replyToReview(rec.locationName, reviewId, body);
    await prisma.gbpReviewRecord.update({
      where: { reviewId },
      data: {
        replyState: "POSTED",
        ownerReplyComment: body,
        ownerReplyUpdateTime: new Date(),
        postedAt: new Date(),
        postedByUserId: userId,
        autoPosted: false,
      },
    });
    revalidatePath(GBP_PATH);
    return { ok: true };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Failed to post reply" };
  }
}

/** Delete the owner reply for a stored review on Google, then reset its state. */
export async function deleteGbpReplyForRecord(
  reviewId: string
): Promise<{ ok: true } | { error: string }> {
  await requireAdminOrManager();
  if (!isGbpConfigured()) return { error: "GBP is not configured" };
  const rec = await prisma.gbpReviewRecord.findUnique({ where: { reviewId } });
  if (!rec) return { error: "Review not found" };
  try {
    await deleteReply(rec.locationName, reviewId);
    await prisma.gbpReviewRecord.update({
      where: { reviewId },
      data: {
        replyState: "NONE",
        ownerReplyComment: null,
        ownerReplyUpdateTime: null,
        draftText: null,
        draftedAt: null,
        postedAt: null,
      },
    });
    revalidatePath(GBP_PATH);
    return { ok: true };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Failed to delete reply" };
  }
}
