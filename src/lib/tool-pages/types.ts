import { RUN_NOW_TOOLS, type RunNowTool } from "@/lib/agencies/constants";

export type ToolKey = RunNowTool;
export type ToolStatus = "on" | "off" | "setup" | "problem";
export type ToolTab = "review" | "clients" | "history";

export type ToolClientRow = {
  clientAccountId: string;
  businessName: string;
  status: ToolStatus;
  problem: string | null;
  fixHref: string | null;
  /** ISO time of the last run. */
  last: string | null;
  next: string | null;
  mode: string;
  rowKey?: string;
};

export type Paged<T> = { items: T[]; page: number; pages: number; total: number };
export type ToolCounts = { agencyId: string; on: number; setup: number; problem: number; review: number };

export const PAGE_SIZE = 50;

/** A tool with a portal tool page (`/portal/tools/<tool>`). */
export function isOverviewTool(tool: string): tool is ToolKey {
  return (RUN_NOW_TOOLS as readonly string[]).includes(tool);
}

/**
 * Where a link about one tool should go: the agency's portal tool page (through the team route that
 * sets the switcher scope) when the agency is known, else the team's cross-agency overview.
 */
export function toolPageHref(agencyId: string | null | undefined, tool: ToolKey): string {
  return agencyId ? `/admin/agencies/${encodeURIComponent(agencyId)}/tools/${tool}` : `/tools/${tool}`;
}

export function clampPage(raw: string | undefined, total: number): number {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const n = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(n, pages);
}

export function pageSlice<T>(items: T[], page: number): Paged<T> {
  const total = items.length;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const p = Math.min(Math.max(1, page), pages);
  return { items: items.slice((p - 1) * PAGE_SIZE, p * PAGE_SIZE), page: p, pages, total };
}

/** Every row on one page: the Clients tab searches, filters and pages in the browser. */
export function allRows<T>(items: T[]): Paged<T> {
  return { items, page: 1, pages: 1, total: items.length };
}

export function portalErrorText(kind: "publish" | "other"): string {
  return kind === "publish"
    ? "Publishing failed. Try again, or ask your account manager."
    : "Something went wrong. Ask your account manager.";
}

const STATUS_ORDER: Record<ToolStatus, number> = { problem: 0, setup: 1, on: 2, off: 3 };

export function sortClientRows(rows: ToolClientRow[]): ToolClientRow[] {
  return [...rows].sort(
    (a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.businessName.localeCompare(b.businessName)
  );
}

/**
 * One page of a list merged from two sources, newest first. Each source gives its newest
 * `page * PAGE_SIZE` rows, which is enough to fill that page of the merged list.
 */
export async function mergedPage<T>(
  total: number,
  rawPage: number,
  load: (take: number) => Promise<{ item: T; sortAt: string }[]>,
): Promise<Paged<T>> {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(Math.max(1, Number.isFinite(rawPage) ? Math.floor(rawPage) : 1), pages);
  const merged = (await load(page * PAGE_SIZE)).sort((a, b) => (a.sortAt < b.sortAt ? 1 : a.sortAt > b.sortAt ? -1 : 0));
  const items = merged.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((m) => m.item);
  return { items, page, pages, total };
}
