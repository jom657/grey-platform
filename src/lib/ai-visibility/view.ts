// One client's AI visibility for a viewer: the platform team, agency staff, or the client (and the
// report). Clients never get snippets, other businesses, cited sites, errors, schedule or cost.
import { TREND_MONTHS } from "./constants";
import { isPaused, isStale, monthKey, nextCheckOn, refreshAfter } from "./run-state";
import { ENGINE_LABELS, parseResults, type AiEngine } from "./types";

export type AiVisibilityLevel = "team" | "staff" | "client";
export type AiVisibilityState = "ok" | "none" | "no-services" | "off" | "not-configured";

export type RunRow = {
  id: string;
  status: "RUNNING" | "DONE" | "FAILED";
  trigger: "SCHEDULED" | "MANUAL";
  startedAt: Date;
  answers: number;
  found: number;
  score: number | null;
  results: unknown;
  costUsd: number | null;
  error: string | null;
};

export type AiVisibilityView = {
  state: AiVisibilityState;
  latest: {
    checkedAt: string;
    found: number;
    answers: number;
    score: number;
    engines: { engine: AiEngine; label: string; found: number; answers: number }[];
    questions: { text: string; cells: { engine: AiEngine; status: "ok" | "error"; found: boolean; how: "link" | "name" | null; snippet?: string | null }[] }[];
    named?: { name: string; count: number }[];
    sources?: { domain: string; count: number }[];
  } | null;
  prevScore: number | null;
  trend: { month: string; score: number }[];
  running: boolean;
  nextCheck: string | null;
  refreshAfter: string | null;
  paused: boolean;
  error: string | null;
  /** Set by the action: the viewer may press Refresh (team ADMIN/MANAGER, agency staff). */
  canRefresh: boolean;
  costUsd?: number | null;
};

export const STAFF_ERROR = "The last check failed. Try Refresh later.";
export const RUN_SELECT = {
  id: true, status: true, trigger: true, startedAt: true, answers: true, found: true, score: true, results: true, costUsd: true, error: true,
} as const;

const TOP = 8;

function tally(values: string[], key: "name" | "domain"): { name: string; count: number }[] | { domain: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, TOP);
  return key === "name" ? sorted.map(([name, count]) => ({ name, count })) : sorted.map(([domain, count]) => ({ domain, count }));
}

export function emptyView(state: AiVisibilityState): AiVisibilityView {
  return { state, latest: null, prevScore: null, trend: [], running: false, nextCheck: null, refreshAfter: null, paused: false, error: null, canRefresh: false };
}

/** Newest DONE run per month, newest first. */
function monthlyDone(runs: RunRow[]): RunRow[] {
  const seen = new Set<string>();
  return runs
    .filter((r) => r.status === "DONE" && r.score !== null)
    .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
    .filter((r) => {
      const m = monthKey(r.startedAt);
      if (seen.has(m)) return false;
      seen.add(m);
      return true;
    });
}

export function buildAiVisibilityView(runs: RunRow[], level: AiVisibilityLevel, opts: { now: Date; state?: AiVisibilityState }): AiVisibilityView {
  const { now } = opts;
  const staff = level !== "client";
  const sorted = [...runs].sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
  const done = sorted.filter((r) => r.status === "DONE" && r.score !== null);
  const latestRun = done[0] ?? null;
  const results = latestRun ? parseResults(latestRun.results) : null;
  const monthly = monthlyDone(sorted);

  const base = emptyView(latestRun && results ? "ok" : (opts.state ?? "none"));
  if (latestRun && results) {
    const cells = results.questions.flatMap((q) => q.cells.filter((c) => c.status === "ok"));
    base.latest = {
      checkedAt: latestRun.startedAt.toISOString(),
      found: latestRun.found,
      answers: latestRun.answers,
      score: latestRun.score as number,
      engines: results.engines.map((e) => ({ ...e, label: ENGINE_LABELS[e.engine] })),
      questions: results.questions.map((q) => ({
        text: q.text,
        cells: q.cells.map((c) => (staff ? { engine: c.engine, status: c.status, found: c.found, how: c.how, snippet: c.snippet } : { engine: c.engine, status: c.status, found: c.found, how: c.how })),
      })),
      ...(staff
        ? {
            named: tally(cells.flatMap((c) => c.named), "name") as { name: string; count: number }[],
            sources: tally(cells.flatMap((c) => c.sources), "domain") as { domain: string; count: number }[],
          }
        : {}),
    };
    const latestMonth = monthKey(latestRun.startedAt);
    base.prevScore = monthly.find((r) => monthKey(r.startedAt) < latestMonth)?.score ?? null;
    base.trend = monthly
      .slice(0, TREND_MONTHS)
      .reverse()
      .map((r) => ({ month: monthKey(r.startedAt), score: r.score as number }));
  }
  if (!staff) return base;

  const states = sorted.map((r) => ({ status: r.status, trigger: r.trigger, startedAt: r.startedAt }));
  base.running = sorted.some((r) => r.status === "RUNNING" && !isStale(r, now));
  base.paused = isPaused(states, now);
  const after = refreshAfter(states, now);
  base.refreshAfter = after ? after.toISOString() : null;
  base.nextCheck = opts.state === "no-services" ? null : nextCheckOn(states, now).toISOString();
  const newest = sorted[0];
  const newestFailed = newest && (newest.status === "FAILED" || isStale(newest, now));
  if (newestFailed) base.error = level === "team" ? (newest.error ?? "Check failed") : STAFF_ERROR;
  if (level === "team") base.costUsd = latestRun?.costUsd ?? null;
  return base;
}
