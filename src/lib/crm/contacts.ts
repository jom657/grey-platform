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

/** Fuller single-contact view. `GET /contacts/{id}` returns more than the
 *  search projection (tags, custom fields, source), so agents can read a
 *  contact's full record without a second lookup. */
export type ContactDetails = {
  id: string;
  name: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  tags: string[];
  source: string | null;
  dateAdded: string | null;
  customFields: { id: string; value: unknown }[];
};

type RawContactDetails = RawContact & {
  tags?: string[];
  source?: string;
  dateAdded?: string;
  customFields?: { id?: string; value?: unknown }[];
};

type ContactResponse = {
  contact?: RawContactDetails;
};

/** Fetches one contact by id. HighLevel nests the payload under `contact`;
 *  falls back to a top-level object if the shape differs. */
export async function getContact(args: {
  locationId: string;
  contactId: string;
}): Promise<ContactDetails> {
  const json = await crmFetchJson<ContactResponse & RawContactDetails>(
    args.locationId,
    `/contacts/${args.contactId}`
  );
  const c = json.contact ?? json;

  return {
    id: c.id ?? args.contactId,
    name: bestContactName(c),
    firstName: c.firstName ?? null,
    lastName: c.lastName ?? null,
    email: c.email ?? null,
    phone: c.phone ?? null,
    tags: c.tags ?? [],
    source: c.source ?? null,
    dateAdded: c.dateAdded ?? null,
    customFields: (c.customFields ?? []).map((f) => ({
      id: f.id ?? "",
      value: f.value ?? null,
    })),
  };
}
