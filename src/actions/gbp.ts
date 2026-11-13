"use server";

import { HOUSE_AGENCY_ID } from "@/lib/agencies/constants";
import { clearAgencyGoogleCache, locationUsableByClient } from "@/lib/agencies/google";
import { agencyHasGbpLogin, pushClientGbpIds } from "@/lib/clients/sync-magnet";
import { featureClientWhere } from "@/lib/agencies/features";
import { clientScopeWhere, getAgencyScope } from "@/lib/agencies/scope";
import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { magnetQuery, isMagnetConfigured } from "@/lib/magnet/db";
import { updateMagnetClient } from "@/lib/magnet/clients-admin";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { isGbpConfigured } from "@/lib/gbp/oauth";
import { listLocations, listReviews, replyToReview, deleteReply } from "@/lib/gbp/api";
import { draftReviewReply } from "@/lib/gbp/reply-drafter";
import { getOrCreateGbpConfig, pickGbpConfigPatch, type GbpConfigInput } from "@/lib/gbp/config";
import { suggestLocationMatches } from "@/lib/gbp/mapping";
import {
  resolveGbpLinkage,
  getClientGbpLocations,
  parseGbpIds,
} from "@/lib/gbp/linkage";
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

/** One row per active client for the GBP Automation overview table. Excludes
 *  clients disabled in the magnet warehouse (client_status = false), mirroring
 *  the LSA active-client rule — a cancelled client must drop out of the list. */
export async function listGbpClientRows(): Promise<GbpClientRow[]> {
  await requireAdminOrManager();
  const clients = await prisma.clientAccount.findMany({
    where: { status: "ACTIVE", ...clientScopeWhere(await getAgencyScope()), ...featureClientWhere("tool:gbp") }, // hub-archived clients out
    select: {
      id: true,
      businessName: true,
      magnetClientId: true,
      gbpLocationIds: true,
      project: { select: { name: true } },
      gbpConfig: { select: { enabled: true, monitorEnabled: true, replyMode: true } },
    },
    orderBy: { businessName: "asc" },
  });

  // Show only clients that are ACTIVE in the magnet warehouse — the same
  // "active clients only" rule LSA uses (`client_status IS DISTINCT FROM false`).
  // A hub client with no magnet link, or one whose magnet row is cancelled, is
  // not a tracked active client and drops out. When magnet is unconfigured we
  // fall back to the hub-active list so the page still works.
  let visible = clients;
  if (isMagnetConfigured()) {
    const active = await magnetQuery<{ id: number }>(
      "SELECT id FROM clients WHERE client_status IS DISTINCT FROM false"
    );
    const activeIds = new Set(active.map((r) => r.id));
    visible = clients.filter((c) => c.magnetClientId != null && activeIds.has(c.magnetClientId));
  }

  return visible.map((c) => ({
    clientAccountId: c.id,
    businessName: c.businessName,
    projectName: c.project?.name ?? null,
    locationCount: parseGbpIds(c.gbpLocationIds).length,
    enabled: c.gbpConfig?.enabled ?? false,
    monitorEnabled: c.gbpConfig?.monitorEnabled ?? false,
    replyMode: c.gbpConfig?.replyMode ?? "MANUAL",
    hasConfig: !!c.gbpConfig,
  }));
}

/** Cancelled clients (magnet client_status = false) that still have at least one
 *  linked GBP location — i.e. we can still fetch their reviews even though the
 *  client is cancelled. Surfaced in the "Cancelled" tab for cleanup/awareness. */
export async function listGbpCancelledRows(): Promise<GbpClientRow[]> {
  await requireAdminOrManager();
  if (!isMagnetConfigured()) return [];
  const cancelled = await magnetQuery<{ id: number }>(
    "SELECT id FROM clients WHERE client_status IS NOT DISTINCT FROM false"
  );
  const cancelledIds = cancelled.map((r) => r.id);
  if (cancelledIds.length === 0) return [];
  const clients = await prisma.clientAccount.findMany({
    where: { magnetClientId: { in: cancelledIds }, ...clientScopeWhere(await getAgencyScope()), ...featureClientWhere("tool:gbp") },
    select: {
      id: true,
      businessName: true,
      gbpLocationIds: true,
      project: { select: { name: true } },
      gbpConfig: { select: { enabled: true, monitorEnabled: true, replyMode: true } },
    },
    orderBy: { businessName: "asc" },
  });
  return clients
    .map((c) => ({ c, count: parseGbpIds(c.gbpLocationIds).length }))
    .filter(({ count }) => count > 0) // fetchable GBP only
    .map(({ c, count }) => ({
      clientAccountId: c.id,
      businessName: c.businessName,
      projectName: c.project?.name ?? null,
      locationCount: count,
      enabled: c.gbpConfig?.enabled ?? false,
      monitorEnabled: c.gbpConfig?.monitorEnabled ?? false,
      replyMode: c.gbpConfig?.replyMode ?? "MANUAL",
      hasConfig: !!c.gbpConfig,
    }));
}

// ---------------------------------------------------------------------------
// Overview summary — the GBP-location funnel shown at the top of the page.
// Counts every GBP location in the Google account and buckets it so the parts
// reconcile: total = active + cancelled + unlinked (single unit, always sums).
// ---------------------------------------------------------------------------

export type GbpOverviewSummary = {
  /** Every GBP location in the connected Google account (the "GBP accounts"). */
  totalLocations: number;
  /** Locations linked to a client (active + cancelled). */
  linkedLocations: number;
  /** Linked to a client that is active (hub-active + magnet-active). */
  activeLocations: number;
  /** Linked to a client that is NOT active (cancelled / archived). */
  cancelledLocations: number;
  /** Not linked to any client yet. */
  unlinkedLocations: number;
  /** Cancelled clients that still have ≥1 linked location (matches the tab). */
  cancelledClients: number;
};

const EMPTY_SUMMARY: GbpOverviewSummary = {
  totalLocations: 0, linkedLocations: 0, activeLocations: 0,
  cancelledLocations: 0, unlinkedLocations: 0, cancelledClients: 0,
};

/** Location-level funnel for the overview header. Every location is counted
 *  once into exactly one bucket, so active + cancelled + unlinked === total. */
export async function getGbpOverviewSummary(): Promise<GbpOverviewSummary> {
  await requireAdminOrManager();
  if (!isGbpConfigured()) return EMPTY_SUMMARY;

  const { locations, ownerByLocation, locationsByClient } = await resolveGbpLinkage();
  const total = locations.length;

  // Which owning client accounts count as "active" — same rule as the client
  // list: hub-ACTIVE and (when magnet is configured) magnet client_status active.
  const ownerIds = [...new Set(ownerByLocation.values())];
  const accounts = ownerIds.length
    ? await prisma.clientAccount.findMany({
        where: { id: { in: ownerIds } },
        select: { id: true, magnetClientId: true, status: true },
      })
    : [];

  let activeMagnet: Set<number> | null = null;
  if (isMagnetConfigured()) {
    const active = await magnetQuery<{ id: number }>(
      "SELECT id FROM clients WHERE client_status IS DISTINCT FROM false"
    );
    activeMagnet = new Set(active.map((r) => r.id));
  }
  const activeAccountIds = new Set(
    accounts
      .filter((a) => a.status === "ACTIVE" && (activeMagnet == null || (a.magnetClientId != null && activeMagnet.has(a.magnetClientId))))
      .map((a) => a.id)
  );

  // Bucket each real location exactly once by its owning client's status.
  let activeLoc = 0;
  let linked = 0;
  for (const loc of locations) {
    const clientId = ownerByLocation.get(loc.name);
    if (!clientId) continue; // unlinked
    linked++;
    if (activeAccountIds.has(clientId)) activeLoc++;
  }
  const unlinked = total - linked;
  const cancelledLoc = linked - activeLoc;

  // Cancelled clients (owning ≥1 location, but not an active account).
  const cancelledClients = [...locationsByClient.keys()].filter((id) => !activeAccountIds.has(id)).length;

  return {
    totalLocations: total,
    linkedLocations: linked,
    activeLocations: activeLoc,
    cancelledLocations: cancelledLoc,
    unlinkedLocations: unlinked,
    cancelledClients,
  };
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
  const { notifyWhatsapp, postTopics, ...rest } = pickGbpConfigPatch(patch);
  const data: Prisma.GbpAutomationConfigUpdateInput = { ...rest };
  if (notifyWhatsapp !== undefined) {
    // A nullable Json column needs Prisma.JsonNull to clear, not raw null.
    data.notifyWhatsapp = notifyWhatsapp === null ? Prisma.JsonNull : notifyWhatsapp;
  }
  if (postTopics !== undefined) {
    data.postTopics = postTopics === null ? Prisma.JsonNull : postTopics;
  }
  const cfg = await prisma.gbpAutomationConfig.update({ where: { clientAccountId }, data });
  revalidatePath(GBP_PATH);
  return cfg;
}

// ---------------------------------------------------------------------------
// Client <-> location mapping — driven by ClientAccount.gbpLocationIds (edited
// on the Clients page). See src/lib/gbp/linkage.ts for the resolver.
// ---------------------------------------------------------------------------

/** Locations from GBP not assigned to any client via the GBP id field. */
export async function listUnlinkedGbpLocations(): Promise<GbpLocation[]> {
  await requireAdminOrManager();
  if (!isGbpConfigured()) return [];
  const { locations, ownerByLocation } = await resolveGbpLinkage();
  return locations.filter((l) => !ownerByLocation.has(l.name));
}

/** The GBP locations one client owns (resolved from its id field) — for the
 *  read-only Locations tab in the client detail view. */
export async function listClientGbpLocations(clientAccountId: string): Promise<GbpLocation[]> {
  await requireAdminOrManager();
  if (!isGbpConfigured()) return [];
  return getClientGbpLocations(clientAccountId);
}

// ---------------------------------------------------------------------------
// Auto-match backfill — seed ClientAccount.gbpLocationIds by fuzzy-matching
// unassigned GBP locations to clients by business name. Review-then-apply.
// ---------------------------------------------------------------------------

function locationBelongsToClient(locationAgencyId: string | null, clientAgencyId: string): boolean {
  return (locationAgencyId ?? HOUSE_AGENCY_ID) === clientAgencyId;
}

export type GbpBackfillSuggestion = {
  locationName: string;
  locationId: string;
  title: string;
  address: string | null;
  clientAccountId: string;
  clientBusinessName: string;
  clientActive: boolean;
};

/** Confident (single-client) name matches for every currently-unassigned GBP
 *  location. Matches against ALL clients (active + cancelled) so cancelled
 *  clients still holding a GBP location surface too. */
export async function suggestGbpBackfill(): Promise<GbpBackfillSuggestion[]> {
  await requireAdminOrManager();
  if (!isGbpConfigured()) return [];
  const { locations, ownerByLocation, agencyByLocation } = await resolveGbpLinkage();
  const unassigned = locations.filter((l) => !ownerByLocation.has(l.name));
  if (unassigned.length === 0) return [];

  const clients = await prisma.clientAccount.findMany({
    select: { id: true, businessName: true, magnetClientId: true, status: true, agencyId: true },
  });

  let activeMagnet: Set<number> | null = null;
  if (isMagnetConfigured()) {
    const active = await magnetQuery<{ id: number }>(
      "SELECT id FROM clients WHERE client_status IS DISTINCT FROM false"
    );
    activeMagnet = new Set(active.map((r) => r.id));
  }
  const isActive = (c: { magnetClientId: number | null; status: string }) =>
    c.status === "ACTIVE" && (activeMagnet == null || (c.magnetClientId != null && activeMagnet.has(c.magnetClientId)));

  const meta = new Map(clients.map((c) => [c.id, c]));
  const suggestions = suggestLocationMatches(unassigned, clients.map((c) => ({ id: c.id, businessName: c.businessName })));
  const locByName = new Map(locations.map((l) => [l.name, l]));

  return suggestions.flatMap((s) => {
    const loc = locByName.get(s.locationName);
    const c = meta.get(s.clientAccountId);
    if (!loc || !c) return [];
    // Only suggest a client of the agency whose login found this location.
    if (!locationBelongsToClient(agencyByLocation.get(loc.name) ?? null, c.agencyId)) return [];
    return [{
      locationName: loc.name,
      locationId: loc.name.match(/locations\/([^/]+)/)?.[1] ?? loc.name,
      title: loc.title,
      address: loc.address,
      clientAccountId: c.id,
      clientBusinessName: c.businessName,
      clientActive: isActive(c),
    }];
  });
}

/** Append the chosen location ids to each client's gbpLocationIds (deduped). */
export async function applyGbpBackfill(
  assignments: { clientAccountId: string; locationId: string }[]
): Promise<{ applied: number; clients: number }> {
  await requireAdminOrManager();
  const { locations, agencyByLocation } = await resolveGbpLinkage();
  const byClient = new Map<string, string[]>();
  for (const a of assignments) {
    const arr = byClient.get(a.clientAccountId) ?? [];
    if (!arr.includes(a.locationId)) arr.push(a.locationId);
    byClient.set(a.clientAccountId, arr);
  }
  let applied = 0;
  for (const [clientAccountId, ids] of byClient) {
    const client = await prisma.clientAccount.findUnique({
      where: { id: clientAccountId },
      select: { gbpLocationIds: true, magnetClientId: true, agencyId: true },
    });
    const existing = parseGbpIds(client?.gbpLocationIds);
    const added = ids.filter(
      (id) =>
        !existing.includes(id) &&
        // A location from another agency's login can't be given to this client.
        locations.some(
          (l) =>
            l.name.endsWith(`/locations/${id}`) &&
            client != null &&
            locationBelongsToClient(agencyByLocation.get(l.name) ?? null, client.agencyId),
        ),
    );
    if (added.length === 0) continue;
    const merged = [...existing, ...added];
    await prisma.clientAccount.update({
      where: { id: clientAccountId },
      data: { gbpLocationIds: merged.join(",") },
    });
    // Narrow push to magnet (only gbp_location_ids, never creates a row).
    // Must not fail the hub write.
    clearAgencyGoogleCache();
    if (client?.magnetClientId != null && isMagnetConfigured()) {
      if (client.agencyId === HOUSE_AGENCY_ID) {
        try {
          await updateMagnetClient(client.magnetClientId, {
            gbp_location_ids: merged.join(","),
          });
        } catch (e) {
          console.error("[gbp] magnet gbp_location_ids push failed", e);
        }
      } else if (await agencyHasGbpLogin(client.agencyId)) {
        // Names the agency's login for the loader first; never fails the hub write.
        await pushClientGbpIds(client.magnetClientId, client.agencyId, merged.join(","));
      }
    }
    applied += added.length;
  }
  revalidatePath(GBP_PATH);
  revalidatePath("/analytics/clients");
  return { applied, clients: byClient.size };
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
  // Warm the location cache once (and fail fast): every per-client sync resolves
  // its locations off listLocations(), so if the account fetch is broken we bail
  // here instead of retrying it (and timing out) once per client.
  try {
    await listLocations();
  } catch (e) {
    console.error("[gbp] sync-all: listLocations failed, aborting:", e instanceof Error ? e.message : e);
    return { clients: 0, synced: 0, created: 0 };
  }
  // Every client that has ≥1 GBP location assigned via the id field.
  const clients = await prisma.clientAccount.findMany({
    where: { gbpLocationIds: { not: null } },
    select: { id: true, gbpLocationIds: true },
  });
  const withLocations = clients.filter((c) => parseGbpIds(c.gbpLocationIds).length > 0);
  let synced = 0;
  let created = 0;
  for (const { id } of withLocations) {
    try {
      const r = await syncGbpReviewsForClient(id);
      synced += r.synced;
      created += r.created;
    } catch (e) {
      console.error(`[gbp] sync-all failed for ${id}:`, e instanceof Error ? e.message : e);
    }
  }
  revalidatePath(GBP_PATH);
  return { clients: withLocations.length, synced, created };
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
  if (!(await locationUsableByClient(rec.clientAccountId, rec.locationName))) {
    return { error: "This location isn't linked to the client's agency any more" };
  }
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
  if (!(await locationUsableByClient(rec.clientAccountId, rec.locationName))) {
    return { error: "This location isn't linked to the client's agency any more" };
  }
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
