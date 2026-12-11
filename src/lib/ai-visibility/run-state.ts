// Pure rules about a client's recent checks: due this month, paused, Refresh cool-down, stale RUNNING.
import { FAILED_RETRY_MS, MAX_FAILED_PER_MONTH, REFRESH_COOLDOWN_MS, STALE_RUN_MS } from "./constants";

export type RunState = { status: "RUNNING" | "DONE" | "FAILED"; trigger: "SCHEDULED" | "MANUAL"; startedAt: Date };

export const monthKey = (d: Date) => d.toISOString().slice(0, 7);
export const isStale = (r: RunState, now: Date) => r.status === "RUNNING" && now.getTime() - r.startedAt.getTime() > STALE_RUN_MS;
const failed = (r: RunState, now: Date) => r.status === "FAILED" || isStale(r, now);

/** Two scheduled failures this month and no success: monthly checks wait for a Refresh or next month. */
export function isPaused(runs: RunState[], now: Date): boolean {
  const m = monthKey(now);
  if (runs.some((r) => r.status === "DONE" && monthKey(r.startedAt) === m)) return false;
  return runs.filter((r) => failed(r, now) && r.trigger === "SCHEDULED" && monthKey(r.startedAt) === m).length >= MAX_FAILED_PER_MONTH;
}

/** One check per UTC calendar month; a failure waits 3 days; paused months are skipped. */
export function isDue(runs: RunState[], now: Date): boolean {
  const m = monthKey(now);
  if (runs.some((r) => r.status === "DONE" && monthKey(r.startedAt) === m)) return false;
  if (runs.some((r) => r.status === "RUNNING" && !isStale(r, now))) return false;
  if (runs.some((r) => failed(r, now) && now.getTime() - r.startedAt.getTime() < FAILED_RETRY_MS)) return false;
  return !isPaused(runs, now);
}

/** When the next Refresh is allowed (a DONE check in the last 24 h), else null. */
export function refreshAfter(runs: RunState[], now: Date): Date | null {
  const last = runs
    .filter((r) => r.status === "DONE" && now.getTime() - r.startedAt.getTime() < REFRESH_COOLDOWN_MS)
    .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())[0];
  return last ? new Date(last.startedAt.getTime() + REFRESH_COOLDOWN_MS) : null;
}

/** The first day of next month (UTC), or today when a check is due and the sweep hasn't run yet. */
export function nextCheckOn(runs: RunState[], now: Date): Date {
  if (isDue(runs, now)) return now;
  const firstOfNext = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  const retry = runs
    .filter((r) => failed(r, now) && monthKey(r.startedAt) === monthKey(now) && !isPaused(runs, now))
    .map((r) => r.startedAt.getTime() + FAILED_RETRY_MS)
    .sort((a, b) => b - a)[0];
  const thisMonthDone = runs.some((r) => r.status === "DONE" && monthKey(r.startedAt) === monthKey(now));
  return !thisMonthDone && retry && retry < firstOfNext.getTime() ? new Date(retry) : firstOfNext;
}
