// Calendar-month helpers shared by the client report and the analytics highlights.
import type { WindowRange } from "@/lib/analytics/types";
import { shiftDay } from "@/lib/analytics/window";
import type { CoverageKind } from "@/lib/analytics-store/read";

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

/** The 1st to the last day of `month` (YYYY-MM), as YYYY-MM-DD dates. */
export function wholeMonth(month: string): { start: string; end: string } {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: `${month}-01`, end: `${month}-${String(last).padStart(2, "0")}` };
}

/** True when start..end is exactly one whole calendar month. */
export function isWholeMonth(start: string, end: string): boolean {
  const w = wholeMonth(start.slice(0, 7));
  return start === w.start && end === w.end;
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

/** The month so far: the 1st through `through` (inclusive), against the same number of days of the month before (capped at the 1st). */
export function monthToDateWindow(month: string, through: string): WindowRange {
  const currentStart = monthStart(month);
  const currentEnd = shiftDay(through, 1);
  const days = dayDiff(currentStart, currentEnd);
  const priorStart = monthStart(shiftMonth(month, -1));
  const priorEnd = shiftDay(priorStart, days);
  return { currentStart, currentEnd, priorStart, priorEnd: priorEnd > currentStart ? currentStart : priorEnd, days };
}

/** Fewest days of this month the page needs before it shows live numbers. */
export const LIVE_MIN_DAYS = 3;
/** A source this many days behind the freshest one is left out of the window and named instead. */
export const STALE_BEHIND_DAYS = 5;

export type LoadedThrough = { kind: CoverageKind; through: string };
export type LiveWindow =
  | { win: WindowRange; through: string; stale: LoadedThrough[] }
  | { fallback: true; startsOn: string | null };

/** A freshest loaded day this long before the 1st means the sources are broken, so no start date is promised. */
const BROKEN_BEFORE_DAYS = 7;

/**
 * The live window ends at the oldest source that is keeping up; sources far behind are listed as stale.
 * Too early in the month: a fallback with the day live numbers should start, or null when that day
 * would fall after this month ends or the sources stopped loading well before the month began.
 */
export function liveWindow(now: Date, loaded: LoadedThrough[]): LiveWindow {
  const today = now.toISOString().slice(0, 10);
  const tomorrow = shiftDay(today, 1);
  const month = today.slice(0, 7);
  const lastDay = shiftDay(monthStart(shiftMonth(month, 1)), -1);
  const fallbackFrom = (lag: number) => {
    const day = shiftDay(`${month}-03`, lag);
    const startsOn = day < tomorrow ? tomorrow : day;
    return { fallback: true as const, startsOn: startsOn > lastDay ? null : startsOn };
  };
  if (!loaded.length) return fallbackFrom(0);
  const freshest = loaded.reduce((m, l) => (l.through > m ? l.through : m), loaded[0].through);
  const stale = loaded.filter((l) => dayDiff(l.through, freshest) > STALE_BEHIND_DAYS);
  const kept = loaded.filter((l) => !stale.includes(l));
  const through = kept.reduce((m, l) => (l.through < m ? l.through : m), kept[0].through);
  const win = monthToDateWindow(month, through);
  if (win.days < LIVE_MIN_DAYS) {
    if (freshest < shiftDay(monthStart(month), -BROKEN_BEFORE_DAYS)) return { fallback: true, startsOn: null };
    return fallbackFrom(Math.max(0, dayDiff(freshest, today)));
  }
  return { win, through, stale };
}

const shortDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** "Dec 1–8", or "Nov 28–Dec 2" across months (inclusive days). */
export function dayRangeLabel(from: string, to: string): string {
  const a = shortDay(from);
  const b = shortDay(to);
  return from.slice(0, 7) === to.slice(0, 7) ? `${a}–${b.split(" ")[1]}` : `${a}–${b}`;
}

/** A report period with its year: "Nov 1–30, 2026", or "Dec 15, 2026–Jan 14, 2027" across years. */
export function periodLabel(from: string, to: string): string {
  if (from.slice(0, 4) === to.slice(0, 4)) return `${dayRangeLabel(from, to)}, ${from.slice(0, 4)}`;
  return `${shortDay(from)}, ${from.slice(0, 4)}–${shortDay(to)}, ${to.slice(0, 4)}`;
}
