// HighLevel contacts lib layer.
//
// Phase 4b needs contact search for the booking form (admin picks who
// the appointment is with). The contacts API surface is much larger
// than this file lets on — we add functions as features need them
// rather than mirroring every HL endpoint upfront.

import { crmFetchJson } from "./client";

/** Subset of /contacts/search response. We only surface what the
 *  booking-modal picker renders. */
export type ContactSearchResult = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
};

type RawContact = {
  id: string;
  contactName?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
};

type ContactsResponse = {
  contacts?: RawContact[];
};

/** Searches contacts by name / email / phone substring. Returns up to
 *  `limit` matches sorted by HighLevel's default relevance scoring.
 *
 *  Empty query returns the most-recently-updated contacts so the
 *  picker has something to show on first open. */
export async function searchContacts(args: {
  locationId: string;
  query?: string;
  limit?: number;
}): Promise<ContactSearchResult[]> {
  const limit = args.limit ?? 20;

  const url = new URL(
    "/contacts/",
    "https://services.leadconnectorhq.com"
  );
  url.searchParams.set("locationId", args.locationId);
  url.searchParams.set("limit", String(limit));
  if (args.query?.trim()) {
    url.searchParams.set("query", args.query.trim());
  }

  const json = await crmFetchJson<ContactsResponse>(
    args.locationId,
    `${url.pathname}${url.search}`
  );

  return (json.contacts ?? []).map((c) => ({
    id: c.id,
    name: bestContactName(c),
    email: c.email ?? null,
    phone: c.phone ?? null,
  }));
}

function bestContactName(c: RawContact): string {
  if (c.contactName?.trim()) return c.contactName.trim();
  const composed = [c.firstName, c.lastName].filter(Boolean).join(" ").trim();
  if (composed) return composed;
  return c.email ?? c.phone ?? "Unknown contact";
}
