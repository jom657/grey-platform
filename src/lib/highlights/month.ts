import type { WindowRange } from "@/lib/magnet/types";

/** Calendar-month helpers for Monthly Highlights. Months are "YYYY-MM", UTC. */

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function parts(month: string): { y: number; m: number } {
  const [y, m] = month.split("-").map(Number);
  return { y, m };
}

function fmt(y: number, m: number): string {
  // m may be 0 or 13 after stepping; normalize through Date.UTC.
  const d = new Date(Date.UTC(y, m - 1, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function previousMonth(month: string): string {
  const { y, m } = parts(month);
  return fmt(y, m - 1);
}

function nextMonth(month: string): string {
  const { y, m } = parts(month);
  return fmt(y, m + 1);
}

export function monthLabel(month: string): string {
  const { y, m } = parts(month);
  return `${MONTH_NAMES[m - 1]} ${y}`;
}

/** Current = the month, prior = the month before; ends exclusive. */
export function monthWindow(month: string): WindowRange {
  const start = `${month}-01`;
  const end = `${nextMonth(month)}-01`;
  const days = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000);
  return {
    currentStart: start,
    currentEnd: end,
    priorStart: `${previousMonth(month)}-01`,
    priorEnd: start,
    days,
  };
}

/** The last `count` finished months before `now`'s month, newest first. */
export function finishedMonths(now: Date, count: number): string[] {
  let m = previousMonth(fmt(now.getUTCFullYear(), now.getUTCMonth() + 1));
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    out.push(m);
    m = previousMonth(m);
  }
  return out;
}
