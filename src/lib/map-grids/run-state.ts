import { RUN_NOW_COOLDOWN_MS, STALE_RUN_MS } from "./constants";

/** A RUNNING row older than 30 minutes counts as FAILED. */
export function isStaleRun(run: { status: string; ranAt: Date }, now: Date): boolean {
  return run.status === "RUNNING" && now.getTime() - run.ranAt.getTime() > STALE_RUN_MS;
}

/** Run now allows one finished scan per grid per 24 h. A FAILED or stale run doesn't count. */
export function lastRunNowBlock(runs: { status: string; ranAt: Date }[], now: Date): string | null {
  const recent = runs
    .filter((r) => r.status === "DONE" && now.getTime() - r.ranAt.getTime() < RUN_NOW_COOLDOWN_MS)
    .sort((a, b) => b.ranAt.getTime() - a.ranAt.getTime())[0];
  if (!recent) return null;
  return runAgainText(recent.ranAt);
}

/** "You can run this again after <time> UTC" for a run at `ranAt`. */
export function runAgainText(ranAt: Date): string {
  const until = new Date(ranAt.getTime() + RUN_NOW_COOLDOWN_MS);
  const when = until.toLocaleString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return `You can run this again after ${when} UTC`;
}
