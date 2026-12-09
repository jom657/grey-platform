import type { RunNowTool } from "@/lib/agencies/constants";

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

export function portalErrorText(kind: "publish" | "other"): string {
  return kind === "publish"
    ? "Publishing failed. Try again, or ask your account manager."
    : "Something went wrong. Try again, or ask your account manager.";
}

const STATUS_ORDER: Record<ToolStatus, number> = { problem: 0, setup: 1, on: 2, off: 3 };

export function sortClientRows(rows: ToolClientRow[]): ToolClientRow[] {
  return [...rows].sort(
    (a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.businessName.localeCompare(b.businessName)
  );
}
