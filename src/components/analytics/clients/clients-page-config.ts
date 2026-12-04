/**
 * What the Clients page shows. Pure data so a test can pin it down: Billing and
 * Project are not part of this page (Jom, 2026-12-05).
 */

export type ClientsColumn = {
  key: "client" | "services" | "integrations" | "actions";
  label: string;
  className: string;
};

export const CLIENTS_COLUMNS: readonly ClientsColumn[] = [
  { key: "client", label: "Client", className: "font-medium px-4 py-2.5" },
  { key: "services", label: "Services", className: "font-medium px-3 py-2.5 hidden md:table-cell" },
  {
    key: "integrations",
    label: "Integrations",
    className: "font-medium px-3 py-2.5 hidden lg:table-cell text-center",
  },
  { key: "actions", label: "Actions", className: "font-medium px-4 py-2.5 text-right w-[160px]" },
];

export const CLIENTS_COL_SPAN = CLIENTS_COLUMNS.length;

export const CLIENTS_STAT_TILES = [
  { key: "total", label: "Total clients" },
  { key: "active", label: "Active" },
  { key: "integrations", label: "Integrations" },
] as const;

export const CLIENTS_STATUS_OPTIONS = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "archived", label: "Cancelled" },
] as const;

// ---- Host: the team's Clients page or the agency portal's ---------------------------------
// The same components serve both. Portal mode (an agency's own staff) hides everything that is
// the team's: moving a client between agencies, delete, the brain, CallRail, the Muse connector,
// the login pin, the grey Ads link request, the sign-in link and releasing an id.

export type ClientsHost = "team" | "portal";

export const PORTAL_HIDDEN_FEATURES = [
  "agencyPicker",
  "delete",
  "brain",
  "callrail",
  "muse",
  "loginPin",
  "adsLinkRequest",
  "signInLink",
  "releaseId",
] as const;

export type ClientsFeature = (typeof PORTAL_HIDDEN_FEATURES)[number];

/** True when `feature` is shown on `host`. The team sees everything. */
export function clientsFeatureVisible(host: ClientsHost, feature: ClientsFeature): boolean {
  return host === "team" || !PORTAL_HIDDEN_FEATURES.includes(feature);
}

/** What a portal row opens: the existing client report page. The team's table has no row link. */
export function clientRowHref(host: ClientsHost, clientId: string): string | null {
  return host === "portal" ? `/portal/clients/${encodeURIComponent(clientId)}` : null;
}

export const PORTAL_ADD_FROM_GOOGLE_HREF = "/portal/add-clients";
