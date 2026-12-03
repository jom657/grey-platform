import type { AnalyticsWindow, CustomRange, WindowRange } from "./types";

const DAY_MS = 86_400_000;

function fmtDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function addDays(d: Date, n: number): Date {
  const r = new Date(d);
  r.setUTCDate(r.getUTCDate() + n);
  return r;
}

function parseISODate(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1));
}

/** YYYY-MM-DD shifted by n days. */
export function shiftDay(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Resolve a window key into [currentStart, currentEnd) + matching prior period.
 * End is exclusive (day after the last included day) so date ranges compose cleanly.
 * When `key === "custom"`, `custom` must be provided (inclusive start + end);
 * falls back to 30d if not supplied.
 */
export function resolveWindow(
  key: AnalyticsWindow,
  now: Date = new Date(),
  custom?: CustomRange
): WindowRange {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const tomorrow = addDays(today, 1);

  if (key === "custom" && custom) {
    const start = parseISODate(custom.start);
    const exclusiveEnd = addDays(parseISODate(custom.end), 1);
    const days = Math.max(1, Math.round((exclusiveEnd.getTime() - start.getTime()) / DAY_MS));
    return {
      currentStart: fmtDate(start),
      currentEnd: fmtDate(exclusiveEnd),
      priorStart: fmtDate(addDays(start, -days)),
      priorEnd: fmtDate(start),
      days,
    };
  }

  if (key === "7d" || key === "30d" || key === "custom") {
    const days = key === "7d" ? 7 : 30;
    const currentStart = addDays(tomorrow, -days);
    return {
      currentStart: fmtDate(currentStart),
      currentEnd: fmtDate(tomorrow),
      priorStart: fmtDate(addDays(currentStart, -days)),
      priorEnd: fmtDate(currentStart),
      days,
    };
  }

  // MTD: from the 1st of the month through today; prior is the same number of
  // days ending at the 1st of the month.
  const firstOfMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  const days = Math.max(1, Math.round((tomorrow.getTime() - firstOfMonth.getTime()) / DAY_MS));
  return {
    currentStart: fmtDate(firstOfMonth),
    currentEnd: fmtDate(tomorrow),
    priorStart: fmtDate(addDays(firstOfMonth, -days)),
    priorEnd: fmtDate(firstOfMonth),
    days,
  };
}

export function deltaPct(current: number, prior: number): number | null {
  if (prior <= 0) return null;
  return Math.round(((current - prior) / prior) * 100);
}
