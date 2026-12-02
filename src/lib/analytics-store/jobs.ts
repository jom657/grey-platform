// Analytics scheduling (analytics store design §5 re-pull windows, §6 ingestion
// and backfill, §8 operations; Task C5).
//
// - Nightly plan (08:15 UTC; Sundays also the weekly windows): one
//   `analytics-fetch` job per (source, fetcher, day) inside the spec's re-pull
//   window, ending before each source's finality lag.
// - Backfill on first connect (the spec's history per source), at most 2 at a
//   time, only inside the off-hours window, paused while the disk check is red.
// - Maintenance (live only): partition monitor, monthly retention, month-close
//   VACUUM (FREEZE, ANALYZE), weekly parent ANALYZE (./maintenance.ts).
//
// Pre-launch fetch mode (OUTBOUND_MODE=off + ANALYTICS_FETCH=on) starts only the
// worker, the nightly plan and the backfill tick. Fetching only reads from the
// source APIs; nothing in this pipeline sends anything.
import cron from "node-cron";
import { getOutboundMode, type OutboundMode } from "@/lib/platform/outbound";
import { heartbeat } from "@/lib/platform/heartbeat";
import { recordBeat } from "@/lib/scheduler-heartbeat";
import { addDays, localDay, type SourceKind } from "./fetch/types";

export type FetcherName = "gsc" | "ga4" | "ads" | "lsa" | "gbp" | "fb-ads" | "callrail" | "ghl";
export type RunKind = "nightly" | "weekly" | "backfill";

/** The fetchers of each source kind (same names as fetch/index.ts FETCHERS, which pulls in every API client). */
export const KIND_FETCHERS: Record<SourceKind, FetcherName[]> = {
  GOOGLE_GSC: ["gsc"],
  GOOGLE_GA: ["ga4"],
  GOOGLE_ADS: ["ads", "lsa"],
  GOOGLE_GBP: ["gbp"],
  FACEBOOK_ADS: ["fb-ads"],
  CALLRAIL: ["callrail"],
  GHL: ["ghl"],
};

/** Re-pull windows in days (design §5). */
export const REPULL_WINDOWS: Record<FetcherName, { nightly: number; weekly?: number }> = {
  gsc: { nightly: 4 },
  ga4: { nightly: 3 },
  ads: { nightly: 30, weekly: 90 },
  "fb-ads": { nightly: 30, weekly: 90 },
  lsa: { nightly: 7 },
  gbp: { nightly: 7, weekly: 30 },
  callrail: { nightly: 2 },
  ghl: { nightly: 2 },
};

/**
 * The newest day a window may include = the source's today minus this. Today
 * is never complete (1). Search Console final data lags ~2–3 days (design §1),
 * and a `dataState=final` request for a day that isn't final returns nothing,
 * which would load as zeros (C4 concern 5): 3.
 */
export const FINALITY_LAG_DAYS: Record<FetcherName, number> = {
  gsc: 3,
  ga4: 1,
  ads: 1,
  "fb-ads": 1,
  lsa: 1,
  gbp: 1,
  callrail: 1,
  ghl: 1,
};

/** History fetched on first connect (design §6). Sources not listed get none (the spec names no value). */
export const BACKFILL_MONTHS: Partial<Record<FetcherName, number>> = { gsc: 16, ga4: 13, ads: 13, "fb-ads": 13 };

/** Search Console reports in Pacific Time (design §4.3). */
export const GSC_TIME_ZONE = "America/Los_Angeles";

export const BACKFILL_MAX_CONCURRENT = 2;
/** Off-hours for backfills, server UTC, "HH:MM-HH:MM" (may wrap midnight). Override: ANALYTICS_BACKFILL_HOURS. */
export const DEFAULT_BACKFILL_HOURS = "01:00-06:00";

export const CRON = {
  nightly: "15 8 * * *", // 00:15 PST / 01:15 PDT: every source's yesterday is over; well before 09:00 ET
  backfill: "*/10 * * * *", // gate checked inside (off-hours, disk)
  partitions: "40 0 * * *",
  retention: "0 2 2 * *", // 2nd of the month, inside off-hours
  vacuum: "0 3 3 * *", // 3rd: the month two back has left the 30-day re-pull window
  analyze: "0 4 * * 0", // Sundays
} as const;

export interface PlanSource {
  sourceId: number;
  kind: SourceKind;
  timeZone: string | null;
  active: boolean;
}

export interface FetchWindow {
  sourceId: number;
  fetcher: FetcherName;
  from: string;
  to: string;
  runKind: RunKind;
}

export interface FetchJobData {
  sourceId: number;
  fetcher: FetcherName;
  day: string;
  runKind: RunKind;
  /** The UTC day the job was planned (part of the job id, so a kept failed job never blocks the next night's). */
  planDay: string;
}

/** The source's own calendar day at `now` (Search Console: Pacific Time). */
export function sourceToday(now: Date, source: Pick<PlanSource, "kind" | "timeZone">): string {
  return localDay(now, source.kind === "GOOGLE_GSC" ? GSC_TIME_ZONE : source.timeZone);
}

export function isWeeklyRun(now: Date): boolean {
  return now.getUTCDay() === 0;
}

/** HighLevel tokens connect only at switch-over, so it is fetched only in live. */
export function fetcherAllowed(fetcher: FetcherName, mode: OutboundMode): boolean {
  return fetcher !== "ghl" || mode === "live";
}

export function planWindows(
  sources: PlanSource[],
  now: Date,
  opts: { weekly: boolean; outboundMode: OutboundMode },
): FetchWindow[] {
  const out: FetchWindow[] = [];
  for (const s of sources) {
    if (!s.active) continue;
    const today = sourceToday(now, s);
    for (const fetcher of KIND_FETCHERS[s.kind] ?? []) {
      if (!fetcherAllowed(fetcher, opts.outboundMode)) continue;
      const w = REPULL_WINDOWS[fetcher];
      const weekly = opts.weekly && w.weekly !== undefined;
      const days = weekly ? w.weekly! : w.nightly;
      const to = addDays(today, -FINALITY_LAG_DAYS[fetcher]);
      out.push({ sourceId: s.sourceId, fetcher, from: addDays(to, -(days - 1)), to, runKind: weekly ? "weekly" : "nightly" });
    }
  }
  return out;
}

export function windowDays(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

export function jobsForWindows(windows: FetchWindow[], planDay: string): FetchJobData[] {
  return windows.flatMap((w) =>
    windowDays(w.from, w.to).map((day) => ({ sourceId: w.sourceId, fetcher: w.fetcher, day, runKind: w.runKind, planDay })),
  );
}

/** BullMQ custom ids can't contain ":" (bullmq 5). */
export function fetchJobId(d: FetchJobData): string {
  return `af-${d.sourceId}-${d.fetcher}-${d.day}-${d.runKind}-${d.planDay}`;
}

/** `day` moved by n calendar months, clamped to the target month's last day. */
export function addMonths(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const total = y * 12 + (m - 1) + n;
  const ty = Math.floor(total / 12);
  const tm = total - ty * 12;
  const last = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  return `${String(ty).padStart(4, "0")}-${String(tm + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

export function monthStart(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

/** The oldest day a backfill reaches for this source and fetcher, or null when it has none. */
export function backfillTarget(now: Date, source: Pick<PlanSource, "kind" | "timeZone">, fetcher: FetcherName): string | null {
  const months = BACKFILL_MONTHS[fetcher];
  return months ? addMonths(sourceToday(now, source), -months) : null;
}

export interface HoursWindow {
  startMin: number;
  endMin: number;
}

export function parseHoursWindow(raw: string | undefined): HoursWindow {
  const s = (raw ?? "").trim() || DEFAULT_BACKFILL_HOURS;
  const m = s.match(/^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/);
  const toMin = (h: string, mm: string) => {
    const hh = Number(h);
    const mi = Number(mm);
    if (hh > 24 || mi > 59 || (hh === 24 && mi > 0)) throw new Error(`invalid time ${h}:${mm}`);
    return hh * 60 + mi;
  };
  if (!m) throw new Error(`ANALYTICS_BACKFILL_HOURS must look like 01:00-06:00, got ${s}`);
  return { startMin: toMin(m[1], m[2]), endMin: toMin(m[3], m[4]) };
}

/** Inside [start, end) in UTC; a window whose end is before its start wraps midnight. */
export function inHoursWindow(now: Date, w: HoursWindow): boolean {
  const t = now.getUTCHours() * 60 + now.getUTCMinutes();
  return w.startMin <= w.endMin ? t >= w.startMin && t < w.endMin : t >= w.startMin || t < w.endMin;
}

// ── Backfill ────────────────────────────────────────────────────────────────

export interface BackfillCandidate {
  key: string;
}

/**
 * At most `max` backfills run at once (one per source and fetcher). Each tick
 * starts candidates while slots are free and the gate is open; the rest wait
 * for a later tick. Single Railway instance, so an in-process count is global.
 */
export class BackfillRunner<C extends BackfillCandidate = BackfillCandidate> {
  private readonly active = new Map<string, Promise<void>>();
  constructor(
    private readonly deps: {
      max?: number;
      gateOpen: () => Promise<boolean>;
      candidates: () => Promise<C[]>;
      run: (c: C) => Promise<void>;
    },
  ) {}

  running(): string[] {
    return [...this.active.keys()];
  }

  /** Resolves once that backfill has finished (tests). */
  async settled(key: string): Promise<void> {
    await this.active.get(key)?.catch(() => {});
    await Promise.resolve();
  }

  async tick(): Promise<string[]> {
    const max = this.deps.max ?? BACKFILL_MAX_CONCURRENT;
    if (this.active.size >= max) return [];
    if (!(await this.deps.gateOpen())) return [];
    const started: string[] = [];
    for (const c of await this.deps.candidates()) {
      if (this.active.size >= max) break;
      if (this.active.has(c.key)) continue;
      const p = this.deps
        .run(c)
        .catch((err) => console.error(`[analytics-backfill] ${c.key} failed:`, (err as Error).message))
        .finally(() => this.active.delete(c.key));
      this.active.set(c.key, p);
      started.push(c.key);
    }
    return started;
  }
}

export type DayOutcome = { status: "loaded"; rows: number } | { status: "skipped"; reason: string } | { status: "deferred"; retryAt: Date };

export interface BackfillPlan {
  sourceId: number;
  fetcher: FetcherName;
  /** Oldest day to reach. */
  target: string;
  /** Newest day to start from when nothing is loaded yet (the nightly window's end). */
  end: string;
}

/**
 * Walk one source back, newest first, from the day before the oldest loaded
 * day (the watermark's backfilled_from) to the target. Stops when the gate
 * closes, on the first day that doesn't load, or if a load didn't move the
 * watermark. Progress lives in the database, so the next tick resumes.
 */
export async function runBackfill(
  plan: BackfillPlan,
  deps: {
    gateOpen: () => Promise<boolean>;
    ensurePartitions: (from: string) => Promise<void>;
    oldestLoaded: () => Promise<string | null>;
    runDay: (day: string) => Promise<DayOutcome>;
  },
): Promise<void> {
  await deps.ensurePartitions(monthStart(plan.target));
  let previous: string | null = null;
  for (;;) {
    if (!(await deps.gateOpen())) return;
    const oldest = await deps.oldestLoaded();
    const day = oldest ? addDays(oldest, -1) : plan.end;
    if (day < plan.target || day === previous) return;
    previous = day;
    const out = await deps.runDay(day);
    if (out.status !== "loaded") return;
  }
}

// ── Wiring (database, queue, cron) ──────────────────────────────────────────

const SOURCE_KINDS = Object.keys(KIND_FETCHERS) as SourceKind[];

/** Active sources of active clients. */
export async function listPlanSources(): Promise<PlanSource[]> {
  const { default: prisma } = await import("@/lib/prisma");
  const rows = await prisma.clientDataSourceId.findMany({
    where: { active: true, service: { in: SOURCE_KINDS }, dataSource: { clientAccount: { status: "ACTIVE" } } },
    select: { analyticsKey: true, service: true, timeZone: true, active: true },
    orderBy: { analyticsKey: "asc" },
  });
  return rows.map((r) => ({ sourceId: r.analyticsKey, kind: r.service as SourceKind, timeZone: r.timeZone, active: r.active }));
}

async function ensurePartitions(from?: string): Promise<void> {
  const { withWriter } = await import("./db");
  await withWriter((q) =>
    from ? q.query("SELECT analytics_meta.ensure_partitions($1::date)", [from]) : q.query("SELECT analytics_meta.ensure_partitions()"),
  );
}

/** The nightly plan: partitions, then one job per (source, fetcher, day). */
export async function runNightlyPlan(now = new Date()): Promise<number> {
  const { enqueueFetchJobs } = await import("./fetch-worker");
  await ensurePartitions();
  const windows = planWindows(await listPlanSources(), now, { weekly: isWeeklyRun(now), outboundMode: getOutboundMode() });
  const jobs = jobsForWindows(windows, now.toISOString().slice(0, 10));
  await enqueueFetchJobs(jobs);
  return jobs.length;
}

/** Oldest loaded day per source (source_watermark.backfilled_from). */
async function watermarks(): Promise<Map<number, string | null>> {
  const { withWriter } = await import("./db");
  const rows = await withWriter(
    async (q) =>
      (await q.query<{ source_id: number; backfilled_from: string | null }>(
        "SELECT source_id, backfilled_from::text AS backfilled_from FROM analytics_meta.source_watermark",
      )).rows,
  );
  return new Map(rows.map((r) => [r.source_id, r.backfilled_from]));
}

interface BackfillJob extends BackfillCandidate, BackfillPlan {}

/** Sources whose history doesn't yet reach the target. */
export async function backfillCandidates(now = new Date()): Promise<BackfillJob[]> {
  const mode = getOutboundMode();
  const sources = await listPlanSources();
  const wm = await watermarks();
  const out: BackfillJob[] = [];
  for (const s of sources) {
    for (const fetcher of KIND_FETCHERS[s.kind]) {
      if (!fetcherAllowed(fetcher, mode)) continue;
      const target = backfillTarget(now, s, fetcher);
      if (!target) continue;
      const oldest = wm.get(s.sourceId) ?? null;
      if (oldest && oldest <= target) continue;
      if ((pausedUntil.get(`${s.sourceId}-${fetcher}`) ?? 0) > now.getTime()) continue;
      const end = addDays(sourceToday(now, s), -FINALITY_LAG_DAYS[fetcher]);
      out.push({ key: `${s.sourceId}-${fetcher}`, sourceId: s.sourceId, fetcher, target, end });
    }
  }
  return out;
}

/** Sources whose backfill stopped on a failure wait until the next off-hours night. */
const pausedUntil = new Map<string, number>();

/** Gate: inside off-hours and the disk check isn't red. */
export async function backfillGateOpen(now = new Date()): Promise<boolean> {
  if (!inHoursWindow(now, parseHoursWindow(process.env.ANALYTICS_BACKFILL_HOURS))) return false;
  const { diskCheck } = await import("./maintenance");
  const disk = await diskCheck();
  if (disk.red) console.warn(`[analytics-backfill] paused: ${disk.detail}`);
  return !disk.red;
}

async function runOneBackfill(job: BackfillJob): Promise<void> {
  const { runFetchJob } = await import("./fetch-worker");
  const planDay = new Date().toISOString().slice(0, 10);
  let last: DayOutcome | null = null;
  await runBackfill(job, {
    gateOpen: () => backfillGateOpen(),
    ensurePartitions: (from) => ensurePartitions(from),
    oldestLoaded: async () => (await watermarks()).get(job.sourceId) ?? null,
    runDay: async (day) => {
      const data: FetchJobData = { sourceId: job.sourceId, fetcher: job.fetcher, day, runKind: "backfill", planDay };
      try {
        last = await runFetchJob(data, fetchJobId(data));
      } catch (err) {
        last = { status: "skipped", reason: (err as Error).message };
      }
      return last;
    },
  });
  const outcome = last as DayOutcome | null;
  if (outcome?.status === "deferred") {
    // The source's quota is spent: resume after its retry time.
    pausedUntil.set(job.key, outcome.retryAt.getTime());
  } else if (outcome && outcome.status !== "loaded") {
    // Don't hammer a failing source every 10 minutes: retry after a day.
    pausedUntil.set(job.key, Date.now() + 20 * 3600_000);
  }
}

let backfillRunner: BackfillRunner<BackfillJob> | null = null;

export function getBackfillRunner(): BackfillRunner<BackfillJob> {
  return (backfillRunner ??= new BackfillRunner<BackfillJob>({
    max: BACKFILL_MAX_CONCURRENT,
    gateOpen: () => backfillGateOpen(),
    candidates: () => backfillCandidates(),
    run: (c) => runOneBackfill(c),
  }));
}

async function beat<T>(name: string, fn: () => Promise<T>, detail: (v: T) => string): Promise<void> {
  try {
    const v = await fn();
    recordBeat(name, true, detail(v));
    await heartbeat(name);
  } catch (err) {
    console.error(`[analytics] ${name} failed:`, err);
    recordBeat(name, false, err instanceof Error ? err.message : String(err));
  }
}

let started: { mode: "fetch-only" | "full" } | null = null;

/**
 * Start the analytics worker and its cron jobs. "fetch-only" (pre-launch:
 * OUTBOUND_MODE=off + ANALYTICS_FETCH=on) = worker, nightly plan, backfill;
 * "full" (live) adds the partition monitor, retention, month close and weekly
 * ANALYZE. Heartbeats: analytics-fetch, analytics-partitions,
 * analytics-retention, analytics-vacuum, analytics-analyze.
 */
export async function startAnalyticsJobs(opts: { mode: "fetch-only" | "full" }): Promise<void> {
  if (started) return;
  started = opts;
  const { startAnalyticsFetchWorker } = await import("./fetch-worker");
  const worker = await startAnalyticsFetchWorker();
  worker.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code !== "ECONNREFUSED" && err.code !== "ENOTFOUND") console.error("[analytics-fetch] worker error:", err.message);
  });

  const utc = { timezone: "UTC" };
  cron.schedule(CRON.nightly, () => beat("analytics-fetch", () => runNightlyPlan(), (n) => `jobs=${n}`), utc);
  cron.schedule(
    CRON.backfill,
    () => {
      void getBackfillRunner()
        .tick()
        .then((s) => s.length && console.log(`[analytics-backfill] started ${s.join(", ")}`))
        .catch((err) => console.error("[analytics-backfill] tick failed:", (err as Error).message));
    },
    utc,
  );
  if (opts.mode === "full") {
    const m = await import("./maintenance");
    cron.schedule(CRON.partitions, () => beat("analytics-partitions", () => m.runPartitionMonitor(), (n) => `created=${n}`), utc);
    cron.schedule(CRON.retention, () => beat("analytics-retention", () => m.runAnalyticsRetention(new Date()), (r) => JSON.stringify(r)), utc);
    cron.schedule(CRON.vacuum, () => beat("analytics-vacuum", () => m.runMonthClose(new Date()), (r) => `leaves=${r.length}`), utc);
    cron.schedule(CRON.analyze, () => beat("analytics-analyze", () => m.runParentAnalyze(), (r) => `parents=${r.length}`), utc);
  }
  console.log(`[analytics] worker and ${opts.mode} schedule started`);
}

/** Tests only. */
export function __resetAnalyticsJobsForTests(): void {
  started = null;
  backfillRunner = null;
  pausedUntil.clear();
}
