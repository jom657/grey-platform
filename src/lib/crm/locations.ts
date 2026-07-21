// HighLevel location (sub-account) lib layer.
//
// A thin read wrapper over `GET /locations/{id}`. Surfaces the fields an
// agent or admin actually reads about a sub-account; HighLevel returns a
// much larger object but most of it is billing/config noise.

import { crmFetchJson } from "./client";

/** Lean projection of a HighLevel location. */
export type LocationDetails = {
  id: string;
  name: string | null;
  companyId: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  postalCode: string | null;
  website: string | null;
  timezone: string | null;
  phone: string | null;
  email: string | null;
};

type RawLocation = {
  id?: string;
  name?: string;
  companyId?: string;
  address?: string;
  city?: string;
  state?: string;
  country?: string;
  postalCode?: string;
  website?: string;
  timezone?: string;
  phone?: string;
  email?: string;
};

type LocationResponse = {
  location?: RawLocation;
};

/** Fetches one sub-account's details. HighLevel nests the payload under
 *  `location`; some responses return the object at the top level, so we
 *  fall back to that. */
export async function getLocation(
  locationId: string
): Promise<LocationDetails> {
  const json = await crmFetchJson<LocationResponse & RawLocation>(
    locationId,
    `/locations/${locationId}`
  );
  const l = json.location ?? json;

  return {
    id: l.id ?? locationId,
    name: l.name ?? null,
    companyId: l.companyId ?? null,
    address: l.address ?? null,
    city: l.city ?? null,
    state: l.state ?? null,
    country: l.country ?? null,
    postalCode: l.postalCode ?? null,
    website: l.website ?? null,
    timezone: l.timezone ?? null,
    phone: l.phone ?? null,
    email: l.email ?? null,
  };
}
