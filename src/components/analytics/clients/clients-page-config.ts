/**
 * What the Clients page shows. Pure data so a test can pin it down: Billing and
 * Project are not columns on this page (Jom, 2026-12-05); a row's Actions link to its project
 * (Jom, 2026-12-08).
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
// the team's: moving a client between agencies, delete, the brain, CallRail, the login pin,
// the grey Ads link request, the sign-in link and releasing an id.

export type ClientsHost = "team" | "portal";

export const PORTAL_HIDDEN_FEATURES = [
  "agencyPicker",
  "delete",
  "brain",
  "callrail",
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

/**
 * What a row's client name opens. Portal: the agency's client page. Team: the client's page inside
 * its agency (the old agency URL, which opens that agency's portal). The team's table inside the
 * agency's portal (`inPortal`) stays in the portal: the agency is already picked.
 */
export function clientRowHref(
  host: ClientsHost,
  clientId: string,
  agencyId?: string | null,
  inPortal = false,
): string | null {
  if (host === "portal" || inPortal) return `/portal/clients/${encodeURIComponent(clientId)}`;
  if (!agencyId) return null;
  return `/admin/agencies/${encodeURIComponent(agencyId)}/clients/${encodeURIComponent(clientId)}`;
}

/**
 * Where a row's Project action goes, or null when the client has no project yet (the list never
 * creates one). Team: the project board. Portal: the agency's project page for that client.
 */
export function clientProjectHref(
  host: ClientsHost,
  client: { id: string; linkedProject: { id: string } | null; projectOpenable?: boolean },
): string | null {
  // Portal: the page makes the project on the agency's first write, so it opens for every
  // client once Projects is on. Team: only a project that exists (else "Create project").
  if (host === "portal") {
    return client.linkedProject || client.projectOpenable ? `/portal/projects/${encodeURIComponent(client.id)}` : null;
  }
  return client.linkedProject ? `/projects/${encodeURIComponent(client.linkedProject.id)}` : null;
}

export const PORTAL_ADD_FROM_GOOGLE_HREF = "/portal/add-clients";
