// Form-submission reconciliation: HighLevel API → magnet DB.
//
// Pulls every form submission for a location within a date window and
// upserts into `ghl_forms_submitted` keyed off `submission_id` (the
// table's natural unique index — `unique_form_id`). Idempotent — safe
// to re-run.
//
// This replaces the broken external script that was supposed to keep
// the analytics dashboard's form numbers fresh. Each connected
// HighLevel sub-account becomes a participant; the daily cron + admin
// "Reconcile now" button drive it.

import { crmFetchJson } from "./client";
import { magnetExecute } from "@/lib/magnet/db";

/**
 * HighLevel's `/forms/submissions` row shape. Documented at:
 *   https://highlevel.stoplight.io/docs/integrations/...forms
 *
 * The endpoint returns more fields than we use; we model only what
 * maps cleanly into `ghl_forms_submitted` plus the dedup key. Extra
 * fields are silently dropped to keep the type narrow.
 */
type GhlFormSubmission = {
  id: string;
  formId?: string;
  locationId?: string;
  contactId?: string;
  name?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  /** ISO timestamp string. We pull a date portion for the magnet column. */
  createdAt?: string;
  /** Source / medium / page metadata — present when the form was on a
   *  funnel page with UTM tracking. */
  source?: string;
  medium?: string;
  pageUrl?: string;
  page?: { url?: string; visitType?: string };
  ipAddress?: string;
  formType?: string;
};

type SubmissionsResponse = {
  submissions?: GhlFormSubmission[];
  meta?: { total?: number; currentPage?: number; nextPage?: number | null };
};

export type FormReconcileResult = {
  locationId: string;
  /** How many submissions HighLevel reported in the window. */
  fetched: number;
  /** Rows actually inserted into magnet (excludes ON CONFLICT skips). */
  inserted: number;
  /** Best-effort label for the admin UI. */
  locationName: string | null;
  /** Non-throwing failures so callers can keep going across many locations. */
  error: string | null;
};

/**
 * Reconciles form submissions for ONE location.
 *
 * `daysBack` controls how far back to pull. Default 30 days — enough to
 * catch any late-arriving submissions without rescanning history. Daily
 * cron passes 2 (yesterday + today); manual button passes 30.
 *
 * Returns a result row instead of throwing so an outer loop over many
 * locations can keep going when one fails.
 */
export async function reconcileFormsForLocation(args: {
  locationId: string;
  locationName?: string | null;
  daysBack?: number;
}): Promise<FormReconcileResult> {
  const { locationId, locationName = null } = args;
  const daysBack = args.daysBack ?? 30;

  const endAt = new Date();
  const startAt = new Date(endAt.getTime() - daysBack * 24 * 60 * 60 * 1000);

  try {
    const submissions = await fetchAllSubmissions({
      locationId,
      startAt,
      endAt,
    });

    let inserted = 0;
    for (const sub of submissions) {
      // Only INSERT — relying on `unique_form_id` to skip dupes. Doing
      // it per-row (vs. one big multi-row INSERT) keeps the failure
      // mode local: one bad row doesn't poison the rest. The volume
      // here is small (typically <500/location/month) so the perf cost
      // is fine.
      const result = await upsertFormSubmission(sub, locationId);
      inserted += result;
    }

    return {
      locationId,
      locationName,
      fetched: submissions.length,
      inserted,
      error: null,
    };
  } catch (err) {
    return {
      locationId,
      locationName,
      fetched: 0,
      inserted: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Reconciles every connected sub-account. Sequential to be polite to
 * HighLevel's rate limits + the magnet write pool. Returns one result
 * per location so the admin UI can show a summary + failures table.
 */
export async function reconcileFormsForAllLocations(args: {
  daysBack?: number;
} = {}): Promise<FormReconcileResult[]> {
  // Lazy import to avoid pulling prisma client into modules that don't
  // need it.
  const { default: prisma } = await import("@/lib/prisma");
  const { getCancelledGhlLocationIds } = await import("@/lib/client-status");
  const [rowsAll, cancelled] = await Promise.all([
    prisma.ghlLocation.findMany({
      where: { userType: "Location" },
      select: { locationId: true, name: true },
      orderBy: { name: "asc" },
    }),
    getCancelledGhlLocationIds(),
  ]);
  // Cancelled-client lockdown: skip locations belonging to cancelled clients.
  const rows = rowsAll.filter((r) => !cancelled.has(r.locationId));

  const results: FormReconcileResult[] = [];
  for (const row of rows) {
    const r = await reconcileFormsForLocation({
      locationId: row.locationId,
      locationName: row.name,
      daysBack: args.daysBack,
    });
    results.push(r);
  }
  return results;
}

// ─── Internals ───────────────────────────────────────────────────────────

/** Walks through every page of /forms/submissions until exhausted. */
async function fetchAllSubmissions(args: {
  locationId: string;
  startAt: Date;
  endAt: Date;
}): Promise<GhlFormSubmission[]> {
  const PAGE_LIMIT = 100;
  const MAX_PAGES = 100; // 10k submissions cap per location per run

  const all: GhlFormSubmission[] = [];
  let page = 1;

  for (let i = 0; i < MAX_PAGES; i += 1) {
    const url = new URL(
      "/forms/submissions",
      "https://services.leadconnectorhq.com"
    );
    url.searchParams.set("locationId", args.locationId);
    url.searchParams.set("limit", String(PAGE_LIMIT));
    url.searchParams.set("page", String(page));
    url.searchParams.set("startAt", args.startAt.toISOString());
    url.searchParams.set("endAt", args.endAt.toISOString());

    // crmFetchJson handles auth + token refresh; we just need the path.
    const json = await crmFetchJson<SubmissionsResponse>(
      args.locationId,
      `${url.pathname}${url.search}`
    );

    const batch = json.submissions ?? [];
    all.push(...batch);

    // Stop on short page OR when HighLevel signals there's no next page.
    if (batch.length < PAGE_LIMIT) break;
    if (json.meta?.nextPage == null) break;
    page = json.meta.nextPage;
  }

  return all;
}

/** Maps a GHL submission → magnet row + inserts on conflict-skip.
 *  Returns 1 when a new row was added, 0 otherwise. */
async function upsertFormSubmission(
  sub: GhlFormSubmission,
  fallbackLocationId: string
): Promise<number> {
  // The magnet table uses the date portion of created_at — single date,
  // no time component. ISO yyyy-mm-dd is what Postgres expects for a
  // DATE column.
  const createdDate = sub.createdAt
    ? sub.createdAt.slice(0, 10)
    : null;

  // Construct the best-available full name. GHL sometimes returns just
  // `name`, sometimes split fields; fall back gracefully so the column
  // is at least populated when there's any name info.
  const fullName =
    sub.name ??
    [sub.firstName, sub.lastName].filter(Boolean).join(" ").trim() ??
    null;

  // page_url comes from either the top-level `pageUrl` or the nested
  // `page.url`. Same for visit_type. We prefer the top-level if both
  // exist (newer API responses).
  const pageUrl = sub.pageUrl ?? sub.page?.url ?? null;
  const pageVisitType = sub.page?.visitType ?? null;

  const result = await magnetExecute(
    `INSERT INTO ghl_forms_submitted (
       created_date, submission_id, form_id, full_name, location_id,
       ip_address, source, medium, page_url, page_visit_type, form_type
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     ON CONFLICT (submission_id) DO NOTHING`,
    [
      createdDate,
      sub.id,
      sub.formId ?? null,
      fullName || null,
      sub.locationId ?? fallbackLocationId,
      sub.ipAddress ?? null,
      sub.source ?? null,
      sub.medium ?? null,
      pageUrl,
      pageVisitType,
      sub.formType ?? null,
    ]
  );
  return result.rowCount ?? 0;
}
