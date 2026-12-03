import { z } from "zod";

const trimToNull = (v: unknown) => {
  if (typeof v !== "string") return v;
  const t = v.trim();
  return t.length === 0 ? null : t;
};

const optStr = (max: number) =>
  z.preprocess(trimToNull, z.string().max(max).nullable().optional());

export const EDITABLE_COLUMNS = [
  "client_name",
  "business_name",
  "services",
  "client_drive",
  "client_sheet",
  "website",
  "ga_id",
  "swydo_dasboard_link",
  "geogrids",
  "ghl_location_id",
  "fb_account_id",
  "google_ads_id",
  "lsa_customer_id",
  "geogrid_links",
  "review_link",
  "client_status",
  "advice_local_link",
  "gbp_location_ids",
] as const;

export type EditableColumn = (typeof EDITABLE_COLUMNS)[number];

const TEXT_COLUMNS: ReadonlySet<EditableColumn> = new Set([
  "geogrid_links",
  "review_link",
  "advice_local_link",
  "gbp_location_ids",
]);

export const magnetClientPatchSchema = z.object({
  client_name: optStr(255),
  business_name: optStr(255),
  services: optStr(255),
  client_drive: optStr(255),
  client_sheet: optStr(255),
  website: optStr(255),
  ga_id: optStr(255),
  swydo_dasboard_link: optStr(255),
  geogrids: optStr(255),
  ghl_location_id: optStr(255),
  fb_account_id: optStr(255),
  google_ads_id: optStr(255),
  lsa_customer_id: optStr(255),
  geogrid_links: optStr(2048),
  review_link: optStr(2048),
  client_status: z.boolean().nullable().optional(),
  advice_local_link: optStr(2048),
  gbp_location_ids: optStr(2048),
});

export type MagnetClientPatch = z.infer<typeof magnetClientPatchSchema>;

export const magnetClientCreateSchema = magnetClientPatchSchema.extend({
  business_name: z.preprocess(
    trimToNull,
    z.string().min(1, "Business name is required").max(255)
  ),
});

export type MagnetClientCreate = z.infer<typeof magnetClientCreateSchema>;

export function isEditableColumn(key: string): key is EditableColumn {
  return (EDITABLE_COLUMNS as readonly string[]).includes(key);
}

export { TEXT_COLUMNS };

// Tag embedded in the Error.message thrown by `linkMagnetClientToProject`
// when the target project is already linked to a different magnet client.
// Lives here (not in the "use server" action file) because that file may
// only export async functions.
export { LINK_CONFLICT_MARKER } from "@/lib/clients/link-conflict";
