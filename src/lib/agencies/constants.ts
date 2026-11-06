// Client-safe agency constants and types (no server imports).

/** The seeded Magnet Marketing row. Created by migration 20261107000000. */
export const HOUSE_AGENCY_ID = "agency_magnet";

/** Remembers each team member's agency switcher choice. */
export const AGENCY_SCOPE_COOKIE = "agency-scope";

export const AGENCY_SERVICES = ["GOOGLE_GBP", "GOOGLE_ADS", "WHATSAPP", "CALLRAIL"] as const;
export type AgencyService = (typeof AGENCY_SERVICES)[number];

export type AgencyKind = "HOUSE" | "WHITE_LABEL";

export type AgencySummary = {
  id: string;
  kind: AgencyKind;
  name: string;
  brandName: string;
};
