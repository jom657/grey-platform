// Pure helpers for the sub-project overview (team project page and portal project page).
// No React, no Prisma: callers query with their own client (`prisma` or `tenantDb`) and pass rows.

export type SummaryColumn = { id: string; name: string; color: string; isDone: boolean; count: number };

export type SubprojectSummary = {
  id: string;
  name: string;
  /** In board order. */
  columns: SummaryColumn[];
  /** Open tasks whose due date is before today. */
  overdue: number;
};

export type SummaryTotals = { total: number; done: number; open: number; pct: number };

/**
 * Totals from the columns, so they always agree with what the board shows. A task counts as done
 * when its column is a Done column.
 */
export function summaryTotals(columns: readonly Pick<SummaryColumn, "isDone" | "count">[]): SummaryTotals {
  let total = 0;
  let done = 0;
  for (const c of columns) {
    total += c.count;
    if (c.isDone) done += c.count;
  }
  const pct = total > 0 ? Math.min(100, Math.max(0, Math.round((done / total) * 100))) : 0;
  return { total, done, open: total - done, pct };
}

/** Totals across sub-projects, for the project's one-line summary. */
export function projectTotals(subs: readonly SubprojectSummary[]): SummaryTotals & { overdue: number } {
  const all = subs.flatMap((s) => s.columns);
  return { ...summaryTotals(all), overdue: subs.reduce((n, s) => n + s.overdue, 0) };
}

type SubRow = { id: string; name: string };
type ColRow = { id: string; name: string; color: string; isDone: boolean; position: number; subprojectId: string };

/**
 * One summary per sub-project, in the order given. Counts are keyed by column id (a task belongs
 * where its column is), so a task whose own subprojectId drifted still counts on the right board.
 */
export function buildSubprojectSummaries(
  subs: readonly SubRow[],
  columns: readonly ColRow[],
  taskCountByColumn: ReadonlyMap<string, number>,
  overdueByColumn: ReadonlyMap<string, number>,
): SubprojectSummary[] {
  return subs.map((s) => {
    const cols = columns
      .filter((c) => c.subprojectId === s.id)
      .sort((a, b) => a.position - b.position)
      .map((c) => ({ id: c.id, name: c.name, color: c.color, isDone: c.isDone, count: taskCountByColumn.get(c.id) ?? 0 }));
    const overdue = cols.reduce((n, c) => n + (c.isDone ? 0 : (overdueByColumn.get(c.id) ?? 0)), 0);
    return { id: s.id, name: s.name, columns: cols, overdue };
  });
}

/** "3 sub-projects, 18 open tasks, 2 overdue." */
export function projectSummaryLine(subs: readonly SubprojectSummary[], noun = "sub-project"): string {
  const t = projectTotals(subs);
  const parts = [
    `${subs.length} ${noun}${subs.length === 1 ? "" : "s"}`,
    t.open === 0 && t.total > 0 ? "every task done" : `${t.open} open task${t.open === 1 ? "" : "s"}`,
  ];
  if (t.overdue > 0) parts.push(`${t.overdue} overdue`);
  return `${parts.join(", ")}.`;
}

/** Start of today (UTC), the cut-off for "overdue". */
export function startOfTodayUtc(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}
