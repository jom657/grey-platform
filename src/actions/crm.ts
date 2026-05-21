"use server";

// Server actions for the HighLevel (CRM) integration admin surface.
//
// Naming convention mirrors `lib/crm/*` — public-facing surfaces use the
// "crm" / "CRM" word, internal storage keeps "Ghl" / "ghlLocationId"
// since the HighLevel brand-string filter doesn't see DB columns.

import { requireAdminOrManager } from "@/lib/agents/auth";
import prisma from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { fanOutAgencyInstall, type FanoutResult } from "@/lib/crm/fanout";
import {
  reconcileFormsForAllLocations,
  reconcileFormsForLocation,
  type FormReconcileResult,
} from "@/lib/crm/reconcile-forms";
import {
  reconcileCallsForAllLocations,
  reconcileCallsForLocation,
  type CallReconcileResult,
} from "@/lib/crm/reconcile-calls";
import type { ConnectedLocationView } from "@/lib/crm/types";

/** Lightweight projection of a GhlLocation used by the linkage picker.
 *  Excludes any token fields so the encrypted blob never leaks to the
 *  client bundle. */
export type LocationOption = {
  locationId: string;
  name: string | null;
  companyId: string | null;
};

const SETTINGS_PATH = "/admin/integrations/crm";
const EXPIRING_SOON_MS = 5 * 60 * 1000; // 5 minutes

/**
 * Lists every connected HighLevel sub-account, plus how many MagnetOS
 * projects and clients each one is wired to. Drives the admin
 * connections table.
 *
 * Returned `accessToken` / `refreshToken` are intentionally EXCLUDED from
 * the projection so encrypted blobs never cross the server-client
 * boundary.
 */
export async function listConnectedLocations(): Promise<
  ConnectedLocationView[]
> {
  await requireAdminOrManager();

  const rows = await prisma.ghlLocation.findMany({
    // Agency rows first (they unlock the Sync button) — then locations
    // by installation time. Two orderBy clauses fold into a stable sort.
    orderBy: [{ userType: "desc" }, { installedAt: "desc" }],
    select: {
      id: true,
      locationId: true,
      name: true,
      companyId: true,
      scopes: true,
      installedAt: true,
      lastSyncAt: true,
      tokenExpiresAt: true,
      refreshToken: true,
      userType: true,
      _count: { select: { projects: true, clients: true } },
    },
  });

  const now = Date.now();

  return rows.map((r) => ({
    id: r.id,
    locationId: r.locationId,
    name: r.name,
    companyId: r.companyId,
    scopes: r.scopes,
    installedAt: r.installedAt,
    lastSyncAt: r.lastSyncAt,
    userType: r.userType,
    expiringSoon: r.tokenExpiresAt.getTime() - now < EXPIRING_SOON_MS,
    hasRefreshToken: Boolean(r.refreshToken),
    projectCount: r._count.projects,
    clientCount: r._count.clients,
  }));
}

/**
 * Hard-deletes a GhlLocation row. Any Project / Client that referenced
 * it gets their FK set to NULL via the `onDelete: SetNull` rule in the
 * Prisma schema — they keep working, they just lose the CRM link.
 */
export async function disconnectLocation(locationId: string): Promise<void> {
  await requireAdminOrManager();
  await prisma.ghlLocation.delete({ where: { locationId } });
  revalidatePath(SETTINGS_PATH);
}

// ─── Picker / linkage actions ────────────────────────────────────────────
//
// Used by the linkage UI on Project Settings + AI Agents Client Settings.
// All three are admin/manager-gated and revalidate the relevant page so
// the new selection appears immediately.

/**
 * Lists every connected location as a picker option. Sorted by name
 * (then locationId for the unnamed rows). Returns an empty array when
 * the integration isn't installed — callers render an empty-state.
 */
export async function listLocationOptions(): Promise<LocationOption[]> {
  await requireAdminOrManager();
  const rows = await prisma.ghlLocation.findMany({
    select: { locationId: true, name: true, companyId: true },
    orderBy: [{ name: "asc" }, { locationId: "asc" }],
  });
  return rows.map((r) => ({
    locationId: r.locationId,
    name: r.name,
    companyId: r.companyId,
  }));
}

/**
 * Wires (or unwires) a Project to a HighLevel sub-account. Pass `null`
 * to clear an existing link.
 *
 * No magic happens here — downstream features (Messages tab, Calendar
 * tab) read this column on render. If the location is later deleted,
 * Prisma's `onDelete: SetNull` rule keeps the project intact.
 */
export async function setProjectGhlLocation(
  projectId: string,
  locationId: string | null
): Promise<void> {
  await requireAdminOrManager();
  await prisma.project.update({
    where: { id: projectId },
    data: { ghlLocationId: locationId },
  });
  revalidatePath(`/projects/${projectId}/settings`);
  revalidatePath(`/projects/${projectId}`);
}

/**
 * Wires (or unwires) an AI Agents Client to a HighLevel sub-account.
 * Same semantics as setProjectGhlLocation but for the agents tenant
 * column. Agents in that tenant gain CRM-aware tools once the link is
 * set (Phase 3+).
 */
export async function setClientGhlLocation(
  clientId: string,
  locationId: string | null
): Promise<void> {
  await requireAdminOrManager();
  await prisma.client.update({
    where: { id: clientId },
    data: { ghlLocationId: locationId },
  });
  revalidatePath(`/agents/clients/${clientId}/settings`);
  revalidatePath(`/agents/clients/${clientId}`);
}

/**
 * Materializes one GhlLocation row per sub-account by fanning out from
 * an agency install. Called by the "Sync from HighLevel" admin button.
 *
 * Returns the result so the UI can render a count + any per-location
 * failures. Re-runnable — turns into an idempotent token refresh on
 * subsequent calls.
 */
export async function syncSubAccountsFromAgency(
  agencyLocationId: string
): Promise<FanoutResult> {
  await requireAdminOrManager();
  const result = await fanOutAgencyInstall(agencyLocationId);
  revalidatePath(SETTINGS_PATH);
  return result;
}

/**
 * Lists the agency-scoped (userType="Company") GhlLocation rows so the
 * admin UI can offer the right row to fan out from. Returns an empty
 * array when no agency install exists yet — the UI then prompts the
 * admin to install at the agency level first.
 */
export async function listAgencyLocations(): Promise<
  { locationId: string; name: string | null; companyId: string | null }[]
> {
  await requireAdminOrManager();
  return prisma.ghlLocation.findMany({
    where: { userType: "Company" },
    select: { locationId: true, name: true, companyId: true },
    orderBy: { installedAt: "desc" },
  });
}

/**
 * Reconciles a SINGLE sub-account (forms + calls) in the magnet DB.
 *
 * This is the primary reconcile surface — each row in the connections
 * table has its own Reconcile button that hits this. Returning a tight
 * per-location result keeps the UI responsive (~5-30s) and gives admins
 * granular control over which sub-accounts they care about. Locations
 * that don't have phone numbers provisioned or that 4xx on the calls
 * walk don't block the rest of the table.
 *
 * Daily cron (Phase 5c) will iterate over locations and call this
 * with `daysBack: 2` for incremental top-up.
 */
export async function reconcileLocation(
  locationId: string,
  daysBack: number = 30
): Promise<{
  forms: FormReconcileResult;
  calls: CallReconcileResult;
}> {
  await requireAdminOrManager();

  // Look up name once so both results carry it consistently — saves
  // the UI from having to thread it through.
  const row = await prisma.ghlLocation.findUnique({
    where: { locationId },
    select: { name: true },
  });

  // Sequential — both share rate-limit budget against the same
  // HighLevel tenant.
  const forms = await reconcileFormsForLocation({
    locationId,
    locationName: row?.name ?? null,
    daysBack,
  });
  const calls = await reconcileCallsForLocation({
    locationId,
    locationName: row?.name ?? null,
    daysBack,
  });

  revalidatePath(SETTINGS_PATH);
  return { forms, calls };
}

/**
 * Bulk variant — sequentially reconciles every connected sub-account.
 *
 * Still useful for the daily cron (Phase 5c) and for the rare case
 * when an admin wants to backfill everything in one shot. The UI no
 * longer surfaces this as a button — per-location is the default
 * because it gives immediate feedback. Kept exported for the cron and
 * for power-users who hit it via a console.
 */
export async function reconcileGhlData(daysBack: number = 30): Promise<{
  forms: {
    results: FormReconcileResult[];
    totalFetched: number;
    totalInserted: number;
    failureCount: number;
  };
  calls: {
    results: CallReconcileResult[];
    totalCallsFetched: number;
    totalInserted: number;
    failureCount: number;
    conversationsInspected: number;
  };
}> {
  await requireAdminOrManager();

  const formResults = await reconcileFormsForAllLocations({ daysBack });
  const callResults = await reconcileCallsForAllLocations({ daysBack });

  return {
    forms: {
      results: formResults,
      totalFetched: formResults.reduce((s, r) => s + r.fetched, 0),
      totalInserted: formResults.reduce((s, r) => s + r.inserted, 0),
      failureCount: formResults.filter((r) => r.error).length,
    },
    calls: {
      results: callResults,
      totalCallsFetched: callResults.reduce((s, r) => s + r.callsFetched, 0),
      totalInserted: callResults.reduce((s, r) => s + r.inserted, 0),
      failureCount: callResults.filter((r) => r.error).length,
      conversationsInspected: callResults.reduce(
        (s, r) => s + r.conversationsInspected,
        0
      ),
    },
  };
}
