import { z } from "zod";
import { parseReportDay } from "./report-day";

const trimToNull = (v: unknown) => {
  if (typeof v !== "string") return v;
  const t = v.trim();
  return t.length === 0 ? null : t;
};

const optStr = (max: number) =>
  z.preprocess(trimToNull, z.string().max(max).nullable().optional());

/**
 * Editable ClientAccount fields (the hub). camelCase mirror of the magnet
 * `clients` editable columns plus the app-owned contact block. `businessName`
 * is required on create; everything else is optional/nullable.
 */
export const clientAccountPatchSchema = z.object({
  // Identity
  businessName: optStr(255),
  website: optStr(2048),
  status: z.enum(["ACTIVE", "ARCHIVED"]).optional(),
  // Contact / owner
  contactName: optStr(255),
  contactEmail: optStr(320),
  phone: optStr(64),
  address: optStr(1024),
  serviceArea: optStr(1024),
  // Platform IDs
  gaId: optStr(255),
  fbAccountId: optStr(255),
  googleAdsId: optStr(255),
  ghlLocationId: optStr(255),
  // No lsaCustomerId / gbpLocationIds: on an existing client those ids are
  // edited only on the Data sources card (ClientDataSourceId). A patch that
  // carries them has them stripped here, so a stale form, MCP or REST call
  // can't deactivate ids set on the card.
  // Links & dashboards
  services: optStr(1024),
  clientDrive: optStr(1024),
  clientSheet: optStr(1024),
  swydoDashboardLink: optStr(2048),
  geogrids: optStr(1024),
  geogridLinks: optStr(8192),
  reviewLink: optStr(2048),
  adviceLocalLink: optStr(2048),
  // Day of the month the client's report goes out (1-31). Absent = unchanged, null = cleared.
  reportDay: z
    .unknown()
    .transform((v, ctx) => {
      try {
        return parseReportDay(v);
      } catch (e) {
        ctx.addIssue({ code: "custom", message: (e as Error).message });
        return z.NEVER;
      }
    })
    .optional(),
  // Free-form internal notes.
  notes: optStr(8192),
  // Per-client AI context markdown (hub-only), injected into Claude Code runs.
  aiContext: optStr(32768),
});

export type ClientAccountPatch = z.infer<typeof clientAccountPatchSchema>;

export const clientAccountCreateSchema = clientAccountPatchSchema.extend({
  businessName: z.preprocess(
    trimToNull,
    z.string().min(1, "Business name is required").max(255)
  ),
  // Moving an existing client is a separate action (setClientAgency), so the
  // shared patch path and the MCP tool can't do it.
  agencyId: z.string().min(1, "Choose an agency"),
  // A new client may start with ids (it has none to clobber); after that the
  // Data sources card owns them.
  lsaCustomerId: optStr(255),
  gbpLocationIds: optStr(2048),
});

export type ClientAccountCreate = z.infer<typeof clientAccountCreateSchema>;
