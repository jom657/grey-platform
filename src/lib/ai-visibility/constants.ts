// AI visibility limits (spec docs/superpowers/specs/2026-12-11-ai-visibility-design.md).
export const AI_VISIBILITY_MAX_QUESTIONS = 10;
/** Engine calls in flight at once for one check. */
export const CONCURRENCY = 6;
/** A RUNNING check older than this counts as FAILED ("Check timed out"). */
export const STALE_RUN_MS = 20 * 60_000;
/** Refresh at most once per client per 24 h (a FAILED check doesn't count). */
export const REFRESH_COOLDOWN_MS = 24 * 60 * 60_000;
/** A failed monthly check waits this long before the sweep tries again. */
export const FAILED_RETRY_MS = 3 * 24 * 60 * 60_000;
/** Scheduled failures in one month before monthly checks pause until a Refresh or next month. */
export const MAX_FAILED_PER_MONTH = 2;
/** A report leaves out a check more than this many days before its period end. */
export const REPORT_STALE_DAYS = 45;
/** Questions listed under "Found for" on the report. */
export const FOUND_FOR_MAX = 3;
/** Trend points (months). */
export const TREND_MONTHS = 12;
