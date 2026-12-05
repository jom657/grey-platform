// Calendar-month helpers shared by the client report and the analytics highlights.
import type { WindowRange } from "@/lib/analytics/types";

/** How far back the Before vs after history reads. */
export const MAX_LOOKBACK_MONTHS = 18;

export const ym = (y: number, m0: number) => {
  const d = new Date(Date.UTC(y, m0, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};
export const monthStart = (month: string) => `${month}-01`;
export const shiftMonth = (month: string, n: number) => ym(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + n);

/** The last 12 complete months, newest first (the running month is partial, so it isn't offered). */
export function lastMonths(now: Date = new Date()): string[] {
  const latest = ym(now.getUTCFullYear(), now.getUTCMonth() - 1);
  return Array.from({ length: 12 }, (_, i) => shiftMonth(latest, -i));
}

/** The requested month when it is one of `months`, else the latest. */
export function pickMonth(param: unknown, months: string[]): string {
  return typeof param === "string" && months.includes(param) ? param : months[0];
}

export const dayDiff = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/** One calendar month, compared with the previous calendar month (not "the same number of days before"). */
export function monthWindow(month: string): WindowRange {
  const currentStart = monthStart(month);
  const currentEnd = monthStart(shiftMonth(month, 1));
  return { currentStart, currentEnd, priorStart: monthStart(shiftMonth(month, -1)), priorEnd: currentStart, days: dayDiff(currentStart, currentEnd) };
}

/** From the first day of `startMonth` to the end of `endMonth` (the prior window is unused here). */
export function historyWindow(startMonth: string, endMonth: string): WindowRange {
  const currentStart = monthStart(startMonth);
  const currentEnd = monthStart(shiftMonth(endMonth, 1));
  const days = dayDiff(currentStart, currentEnd);
  const priorStart = new Date(Date.parse(currentStart) - days * 86_400_000).toISOString().slice(0, 10);
  return { currentStart, currentEnd, priorStart, priorEnd: currentStart, days };
}

/** The earliest month whose data starts on the 1st (a month that began mid-way is partial), with its clicks. */
export function firstFullMonth(daily: { date: string; clicks: number; impressions: number }[]): { month: string; clicks: number } | null {
  const byMonth = new Map<string, { first: string; clicks: number }>();
  for (const d of daily) {
    if (d.clicks <= 0 && d.impressions <= 0) continue;
    const m = d.date.slice(0, 7);
    const cur = byMonth.get(m);
    if (!cur) byMonth.set(m, { first: d.date, clicks: d.clicks });
    else {
      if (d.date < cur.first) cur.first = d.date;
      cur.clicks += d.clicks;
    }
  }
  for (const m of [...byMonth.keys()].sort()) {
    const v = byMonth.get(m)!;
    if (v.first === monthStart(m)) return { month: m, clicks: v.clicks };
  }
  return null;
}
