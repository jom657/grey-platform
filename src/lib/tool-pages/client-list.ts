// Search, status filter and sorting for a tool page's Clients tab. Pure, so it runs in the browser on
// the full list of rows (the loaders send every client, see `allRows` in types.ts).
import type { ToolClientRow, ToolStatus } from "./types";

export type StatusFilter = ToolStatus | "all";
export type SortKey = "name" | "status" | "last" | "next";
export type Sort = { key: SortKey; dir: "asc" | "desc" };

export const rowKeyOf = (r: ToolClientRow): string => r.rowKey ?? r.clientAccountId;

export function countByStatus(rows: ToolClientRow[]): Record<ToolStatus, number> {
  const out: Record<ToolStatus, number> = { on: 0, off: 0, setup: 0, problem: 0 };
  for (const r of rows) out[r.status] += 1;
  return out;
}

/** True when every word of the query is somewhere in the name, in any order. */
export function matchesName(name: string, query: string): boolean {
  const hay = name.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
}

export function filterRows(rows: ToolClientRow[], query: string, status: StatusFilter): ToolClientRow[] {
  return rows.filter((r) => (status === "all" || r.status === status) && matchesName(r.businessName, query));
}

const STATUS_RANK: Record<ToolStatus, number> = { problem: 0, setup: 1, on: 2, off: 3 };

/** Sorted by one column, ties by name. Empty dates stay at the bottom in both directions. */
export function sortRows(rows: ToolClientRow[], sort: Sort): ToolClientRow[] {
  const flip = sort.dir === "asc" ? 1 : -1;
  const byName = (a: ToolClientRow, b: ToolClientRow) => a.businessName.localeCompare(b.businessName);
  return [...rows].sort((a, b) => {
    if (sort.key === "name") return flip * byName(a, b);
    if (sort.key === "status") return flip * (STATUS_RANK[a.status] - STATUS_RANK[b.status]) || byName(a, b);
    const x = a[sort.key];
    const y = b[sort.key];
    if (x === y) return byName(a, b);
    if (!x) return 1;
    if (!y) return -1;
    return flip * (x < y ? -1 : 1);
  });
}

/** Sorted by a number of the tool's own, ties by name. Rows without one stay at the bottom both ways. */
export function sortByValue(rows: ToolClientRow[], value: (r: ToolClientRow) => number | null, dir: Sort["dir"]): ToolClientRow[] {
  const flip = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = value(a);
    const y = value(b);
    if (x === y) return a.businessName.localeCompare(b.businessName);
    if (x === null) return 1;
    if (y === null) return -1;
    return flip * (x - y);
  });
}

/**
 * The rows in the order the page first showed them, so a client doesn't jump away when its switch
 * changes its status. Clients that weren't there before come first.
 */
export function keepOrder(rows: ToolClientRow[], order: ReadonlyMap<string, number>): ToolClientRow[] {
  return [...rows].sort((a, b) => (order.get(rowKeyOf(a)) ?? -1) - (order.get(rowKeyOf(b)) ?? -1));
}
