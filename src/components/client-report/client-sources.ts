import type { ClientSource, ClientWindow } from "./views";

/** Tab and header names on the client's Analytics view (plain words for a business owner). */
export const CLIENT_SOURCE_LABELS: Record<ClientSource, string> = {
  overview: "Overview",
  gsc: "Google search",
  ga: "Website visits",
  gbp: "Google profile",
  google: "Google Ads",
  fb: "Facebook Ads",
  lsa: "Local Services Ads",
  calls: "Calls",
  ghl: "Forms and calls",
  map: "Map Tracker",
};

/** The window chips, in order. */
export const CLIENT_WINDOWS: { window: ClientWindow; label: string }[] = [
  { window: "7d", label: "7 days" },
  { window: "30d", label: "30 days" },
  { window: "mtd", label: "This month" },
];
