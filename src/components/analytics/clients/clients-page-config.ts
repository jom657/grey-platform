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
