// `FormSubmitted` webhook handler — real-time gap-fill for the
// magnet DB's `ghl_forms_submitted` table.
//
// The nightly cron in `lib/scheduler.ts` catches anything missed; this
// handler keeps the analytics dashboard within seconds of live for the
// duration between cron runs.
//
// Idempotent — relies on `ghl_forms_submitted.unique_form_id` to skip
// duplicates from re-fired webhooks.

import { magnetExecute } from "@/lib/magnet/db";

/** Subset of the FormSubmitted payload we map to magnet columns. We
 *  defensively model only what's needed; HighLevel returns ~30 fields
 *  per submission and we drop everything else.
 *
 *  Shape varies between API versions — fields are all optional so the
 *  handler doesn't crash on a rename or a payload upgrade. */
type FormSubmittedPayload = {
  // Some payloads put the submission id as `id`, some as `submissionId`.
  // We accept either and prefer the explicit field.
  id?: string;
  submissionId?: string;
  formId?: string;
  locationId?: string;
  contactId?: string;
  name?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  createdAt?: string;
  dateAdded?: string;
  source?: string;
  medium?: string;
  pageUrl?: string;
  page?: { url?: string; visitType?: string };
  ipAddress?: string;
  formType?: string;
};

export async function handleFormSubmitted(
  payload: unknown,
  fallbackLocationId: string | null
): Promise<void> {
  const sub = payload as FormSubmittedPayload;
  const submissionId = sub.submissionId ?? sub.id;
  if (!submissionId) {
    // Without a unique id we can't dedup safely — skip rather than
    // risk inserting duplicates on every retry.
    throw new Error("FormSubmitted payload has no submissionId / id");
  }

  const createdAtIso = sub.createdAt ?? sub.dateAdded ?? null;
  // Magnet column is DATE, not TIMESTAMP — extract just the date part.
  const createdDate = createdAtIso ? createdAtIso.slice(0, 10) : null;

  const fullName =
    sub.name ??
    [sub.firstName, sub.lastName].filter(Boolean).join(" ").trim() ??
    null;
  const pageUrl = sub.pageUrl ?? sub.page?.url ?? null;
  const pageVisitType = sub.page?.visitType ?? null;

  await magnetExecute(
    `INSERT INTO ghl_forms_submitted (
       created_date, submission_id, form_id, full_name, location_id,
       ip_address, source, medium, page_url, page_visit_type, form_type
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     ON CONFLICT (submission_id) DO NOTHING`,
    [
      createdDate,
      submissionId,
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
}
