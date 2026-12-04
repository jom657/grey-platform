// Analytics scheduling (analytics store design §5 re-pull windows, §6 ingestion
// and backfill, §8 operations; Task C5 and its Phase C review fixes).
//
// - Nightly plan (08:15 UTC; Sundays also the weekly windows): one
//   `analytics-fetch` job per (source, fetcher, window), design §6, with a
//   stable job id so an unfinished job is replaced, never duplicated. Each
//   window ends before the source's finality lag. Only agencies with
//   `tool:analytics` are planned.
// - Freshness check (13:30 UTC, before the 09:00 ET SLO even in EDT): pings the
//   `analytics-fetch` dead-man check only when the planned sources are loaded
//   through their window's end (Phase C review I-3).
// - Backfill on first connect (the spec's history per source), at most 2 at a
//   time, in windows (30 days a request for range APIs, 7 for per-day ones),
//   only inside the off-hours window, paused while the disk check is red.
// - Maintenance (live only): partition monitor, monthly retention, month-close
//   VACUUM (FREEZE, ANALYZE), weekly parent ANALYZE (./maintenance.ts).
//
// Pre-launch fetch mode (OUTBOUND_MODE=off + ANALYTICS_FETCH=on) starts only the
// worker, the nightly plan, the freshness check and the backfill tick. Fetching
// only reads from the source APIs; nothing in this pipeline sends anything.
import cron from "node-cron";
import { getOutboundMode, type OutboundMode } from "@/lib/platform/outbound";
import { heartbeat } from "@/lib/platform/heartbeat";
import { recordBeat } from "@/lib/scheduler-heartbeat";
import { addDays, localDay, windowDays, type SourceKind } from "./fetch/types";

export { windowDays };

export type FetcherName = "gsc" | "ga4" | "ads" | "lsa" | "gbp" | "fb-ads" | "callrail" | "ghl";
export type RunKind = "nightly" | "weekly" | "backfill";

/** The analytics feature key (TOOL_FEATURES). Required of every agency, house included. */
export const ANALYTICS_FEATURE = "tool:analytics";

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

/**
 * Days of history fetched on first connect (design §6 said 13–16 months; Jom, 2026-12-05: only the
 * last 30 days). Sources not listed get none beyond their nightly window.
 */
export const BACKFILL_DAYS: Partial<Record<FetcherName, number>> = { gsc: 30, ga4: 30, ads: 30, "fb-ads": 30 };

/**
 * Days per backfill window. Ads and Facebook fetch a window in one request per
 * query; Search Console and GA4 stay one request per day (§5 top-N), so their
 * windows are a week (one load transaction per week).
 */
export const BACKFILL_CHUNK_DAYS: Partial<Record<FetcherName, number>> = { gsc: 7, ga4: 7, ads: 30, "fb-ads": 30 };

/** Search Console reports in Pacific Time (design §4.3). */
export const GSC_TIME_ZONE = "America/Los_Angeles";

export const BACKFILL_MAX_CONCURRENT = 2;
/** Off-hours for backfills, server UTC, "HH:MM-HH:MM" (may wrap midnight). Override: ANALYTICS_BACKFILL_HOURS. */
export const DEFAULT_BACKFILL_HOURS = "01:00-06:00";
/** Share of planned sources (login skips excluded) that must be loaded for the freshness ping. Override: ANALYTICS_FRESHNESS_MIN_SHARE. */
export const DEFAULT_FRESHNESS_MIN_SHARE = 0.95;
/**
 * Above this share of login-skipped sources (overall, or within one source
 * kind) the freshness check fails: a disabled API, a suspended developer token
 * or a dead grey grant skips every source of a kind, and that must not look
 * green (Phase C re-review N-2). Override: ANALYTICS_FRESHNESS_MAX_SKIP_SHARE.
 */
export const DEFAULT_FRESHNESS_MAX_SKIP_SHARE = 0.2;

export const CRON = {
  nightly: "15 8 * * *", // 00:15 PST / 01:15 PDT: every source's yesterday is over; well before 09:00 ET
  freshness: "30 13 * * *", // see the freshness note below
  backfill: "*/10 * * * *", // gate checked inside (off-hours, disk)
  partitions: "40 0 * * *",
  retention: "0 2 2 * *", // 2nd of the month, inside off-hours
  vacuum: "0 3 3 * *", // 3rd: the month two back has left the 30-day re-pull window
  analyze: "0 4 * * 0", // Sundays
} as const;
// Freshness note: the SLO is "loaded by 09:00 US Eastern" (13:00 UTC in EDT,
// 14:00 UTC in EST). The check runs at 13:30 UTC: within 30 minutes of the
// deadline in summer, 30 minutes before it in winter. A missed ping alerts.

export interface PlanSource {
  sourceId: number;
  kind: SourceKind;
  timeZone: string | null;
  active: boolean;
  /** The client's agency (feature check). */
  agency: { kind: string; features: string[] };
  /** Who owns it (platform health names the client; listPlanSources fills these). */
  clientAccountId?: string;
  agencyId?: string;
  clientName?: string;
  createdAt?: Date;
}

export interface FetchWindow {
  sourceId: number;
  fetcher: FetcherName;
  from: string;
  to: string;
  runKind: RunKind;
}

export interface FetchJobData extends FetchWindow {
  /** The UTC day the job was planned. */
  planDay: string;
}

/**
 * Every agency needs tool:analytics to be fetched, the house agency included
 * (no exemption; the pages require the same since C6a fix M6).
 */
export function agencyHasAnalytics(agency: { kind: string; features: string[] }): boolean {
  return agency.features.includes(ANALYTICS_FEATURE);
}

/** The source's own calendar day at `now` (Search Console: Pacific Time). */
export function sourceToday(now: Date, source: Pick<PlanSource, "kind" | "timeZone">): string {
  return localDay(now, source.kind === "GOOGLE_GSC" ? GSC_TIME_ZONE : source.timeZone);
}

export function isWeeklyRun(now: Date): boolean {
  return now.getUTCDay() === 0;
}

/**
 * Fetchers not scheduled for now (Jom, Phase C fix round: CallRail isn't a
 * priority). Remove a name to schedule it again; the fetcher itself is intact.
 */
export const PAUSED_FETCHERS: ReadonlySet<FetcherName> = new Set<FetcherName>(["callrail"]);

/**
 * Whether a fetcher runs: not paused, and HighLevel only in live (its tokens
 * connect at switch-over).
 */
export function fetcherAllowed(fetcher: FetcherName, mode: OutboundMode, paused: ReadonlySet<FetcherName> = PAUSED_FETCHERS): boolean {
  if (paused.has(fetcher)) return false;
  return fetcher !== "ghl" || mode === "live";
}

export function planWindows(
  sources: PlanSource[],
  now: Date,
  opts: { weekly: boolean; outboundMode: OutboundMode; paused?: ReadonlySet<FetcherName> },
): FetchWindow[] {
  const out: FetchWindow[] = [];
  for (const s of sources) {
    if (!s.active || !agencyHasAnalytics(s.agency)) continue;
    const today = sourceToday(now, s);
    for (const fetcher of KIND_FETCHERS[s.kind] ?? []) {
      if (!fetcherAllowed(fetcher, opts.outboundMode, opts.paused)) continue;
      const w = REPULL_WINDOWS[fetcher];
      const weekly = opts.weekly && w.weekly !== undefined;
      const days = weekly ? w.weekly! : w.nightly;
      const to = addDays(today, -FINALITY_LAG_DAYS[fetcher]);
      out.push({ sourceId: s.sourceId, fetcher, from: addDays(to, -(days - 1)), to, runKind: weekly ? "weekly" : "nightly" });
    }
  }
  return out;
}

/** One job per window (design §6). */
export function jobsForWindows(windows: FetchWindow[], planDay: string): FetchJobData[] {
  return windows.map((w) => ({ ...w, planDay }));
}

/** Stable per (source, fetcher): BullMQ dedupes on it. Custom ids can't contain ":" (bullmq 5). */
export function fetchJobId(d: Pick<FetchJobData, "sourceId" | "fetcher"> & Partial<FetchJobData>): string {
  return `af-${d.sourceId}-${d.fetcher}`;
}

/** An unfinished job and tonight's for the same key, as one job covering both windows. */
export function mergeJobWindows(older: FetchJobData, newer: FetchJobData): FetchJobData {
  return {
    ...newer,
    from: older.from < newer.from ? older.from : newer.from,
    to: older.to > newer.to ? older.to : newer.to,
    runKind: older.runKind === "weekly" || newer.runKind === "weekly" ? "weekly" : newer.runKind,
  };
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
  const days = BACKFILL_DAYS[fetcher];
  return days ? addDays(sourceToday(now, source), -days) : null;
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

// ── Freshness (the nightly dead-man check) ──────────────────────────────────

/** The day each planned source should be loaded through: the end of its nightly window (max over its fetchers). */
export function expectedLoadedThrough(sources: PlanSource[], now: Date, mode: OutboundMode): Map<number, string> {
  const out = new Map<number, string>();
  for (const w of planWindows(sources, now, { weekly: false, outboundMode: mode })) {
    const cur = out.get(w.sourceId);
    if (!cur || w.to > cur) out.set(w.sourceId, w.to);
  }
  return out;
}

export interface FreshnessReport {
  expected: number;
  fresh: number;
  loginSkipped: number;
  stale: number[];
  share: number;
  /** Kinds (or "all") whose login-skipped share is above the threshold. */
  skipFailures: { kind: string; skipped: number; of: number; share: number }[];
  ok: boolean;
}

/** A login refusal is the client page's business, not the dead-man check's. */
const LOGIN_SKIP = /: login (\w+)/;

/** The login refusal code in a watermark's last_error (not_connected, broken, feature_off, …), or null if it isn't one. */
export function loginSkipCode(lastError: string | null | undefined): string | null {
  return lastError ? (LOGIN_SKIP.exec(lastError)?.[1] ?? null) : null;
}

export function freshnessReport(
  expected: Map<number, string>,
  watermarks: Map<number, { loadedThrough: string | null; lastError: string | null }>,
  minShare: number,
  opts: { kinds?: Map<number, string>; maxSkipShare?: number } = {},
): FreshnessReport {
  const maxSkip = opts.maxSkipShare ?? DEFAULT_FRESHNESS_MAX_SKIP_SHARE;
  let fresh = 0;
  let loginSkipped = 0;
  const stale: number[] = [];
  const perKind = new Map<string, { skipped: number; of: number }>();
  for (const [sourceId, day] of expected) {
    const kind = opts.kinds?.get(sourceId);
    const k = kind ? (perKind.get(kind) ?? { skipped: 0, of: 0 }) : null;
    if (k) {
      k.of++;
      perKind.set(kind!, k);
    }
    const wm = watermarks.get(sourceId);
    if (wm?.loadedThrough && wm.loadedThrough >= day) fresh++;
    else if (wm?.lastError && LOGIN_SKIP.test(wm.lastError)) {
      loginSkipped++;
      if (k) k.skipped++;
    } else stale.push(sourceId);
  }
  const counted = expected.size - loginSkipped;
  const share = counted === 0 ? (expected.size === 0 ? 1 : 0) : fresh / counted;
  // Skips count against freshness once they pass the threshold, overall or per kind.
  const skipFailures: FreshnessReport["skipFailures"] = [];
  const check = (kind: string, skipped: number, of: number) => {
    if (of > 0 && skipped / of > maxSkip) skipFailures.push({ kind, skipped, of, share: skipped / of });
  };
  check("all", loginSkipped, expected.size);
  for (const [kind, k] of [...perKind.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) check(kind, k.skipped, k.of);
  // "all" is named only when no single kind explains it.
  const named = skipFailures.length > 1 ? skipFailures.filter((f) => f.kind !== "all") : skipFailures;
  return {
    expected: expected.size,
    fresh,
    loginSkipped,
    stale: stale.sort((a, b) => a - b),
    share,
    skipFailures: named,
    ok: share >= minShare && named.length === 0,
  };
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

export type DayOutcome =
  | { status: "loaded"; rows: number }
  | { status: "skipped"; reason: string }
  | { status: "failed"; reason: string }
  | { status: "deferred"; retryAt: Date };

export interface BackfillPlan {
  sourceId: number;
  fetcher: FetcherName;
  /** Oldest day to reach. */
  target: string;
  /** Newest day to start from when nothing is loaded yet (the nightly window's end). */
  end: string;
  /** Days per window. */
  chunkDays: number;
}

/**
 * Walk one source back, newest window first, from the day before the oldest
 * loaded day (the watermark's backfilled_from) to the target. Each window is
 * loaded in one transaction, so the watermark only moves past a window that is
 * fully loaded. Stops when the gate closes, on the first window that doesn't
 * load (retried from the same day next time), or if a load didn't move the
 * watermark. Progress lives in the database, so the next tick resumes.
 */
export async function runBackfill(
  plan: BackfillPlan,
  deps: {
    gateOpen: () => Promise<boolean>;
    ensurePartitions: (from: string) => Promise<void>;
    oldestLoaded: () => Promise<string | null>;
    runWindow: (from: string, to: string) => Promise<DayOutcome>;
  },
): Promise<void> {
  await deps.ensurePartitions(monthStart(plan.target));
  let previous: string | null = null;
  for (;;) {
    if (!(await deps.gateOpen())) return;
    const oldest = await deps.oldestLoaded();
    const to = oldest ? addDays(oldest, -1) : plan.end;
    if (to < plan.target || to === previous) return;
    previous = to;
    const back = addDays(to, -(plan.chunkDays - 1));
    const from = back < plan.target ? plan.target : back;
    const out = await deps.runWindow(from, to);
    if (out.status !== "loaded") return;
  }
}

// ── Wiring (database, queue, cron) ──────────────────────────────────────────

const SOURCE_KINDS = Object.keys(KIND_FETCHERS) as SourceKind[];

/** Active sources of active clients whose agency has tool:analytics (Phase C review I-5). */
export async function listPlanSources(): Promise<PlanSource[]> {
  const { default: prisma } = await import("@/lib/prisma");
  const rows = await prisma.clientDataSourceId.findMany({
    where: {
      active: true,
      service: { in: SOURCE_KINDS },
      dataSource: { clientAccount: { status: "ACTIVE", agency: { features: { has: ANALYTICS_FEATURE } } } },
    },
    select: {
      analyticsKey: true,
      service: true,
      timeZone: true,
      active: true,
      createdAt: true,
      dataSource: {
        select: {
          clientAccount: { select: { id: true, agencyId: true, businessName: true, agency: { select: { kind: true, features: true } } } },
        },
      },
    },
    orderBy: { analyticsKey: "asc" },
  });
  return rows.map((r) => ({
    sourceId: r.analyticsKey,
    kind: r.service as SourceKind,
    timeZone: r.timeZone,
    active: r.active,
    agency: r.dataSource.clientAccount.agency,
    clientAccountId: r.dataSource.clientAccount.id,
    agencyId: r.dataSource.clientAccount.agencyId,
    clientName: r.dataSource.clientAccount.businessName,
    createdAt: r.createdAt,
  }));
}

async function ensurePartitions(from?: string): Promise<void> {
  const { withWriter } = await import("./db");
  await withWriter((q) =>
    from ? q.query("SELECT analytics_meta.ensure_partitions($1::date)", [from]) : q.query("SELECT analytics_meta.ensure_partitions()"),
  );
}

/** The nightly plan: partitions, then one job per (source, fetcher, window). */
export async function runNightlyPlan(now = new Date()): Promise<{ jobs: number; added: number; merged: number; skipped: number }> {
  const { enqueueFetchJobs } = await import("./fetch-worker");
  await ensurePartitions();
  const windows = planWindows(await listPlanSources(), now, { weekly: isWeeklyRun(now), outboundMode: getOutboundMode() });
  const jobs = jobsForWindows(windows, now.toISOString().slice(0, 10));
  const r = await enqueueFetchJobs(jobs);
  return { jobs: jobs.length, ...r };
}

export interface Watermark {
  loadedThrough: string | null;
  backfilledFrom: string | null;
  lastError: string | null;
  lastAttemptAt: Date | null;
}

/**
 * Watermarks of the given sources (or all). The fetch pipeline reads on the
 * writer login; platform health reads on the reader login (`{ login: "reader" }`).
 */
export async function readWatermarks(sourceIds?: number[], opts: { login?: "writer" | "reader" } = {}): Promise<Map<number, Watermark>> {
  const { withWriter, withReader } = await import("./db");
  const withLogin = opts.login === "reader" ? withReader : withWriter;
  const rows = await withLogin(
    async (q) =>
      (
        await q.query<{
          source_id: number;
          loaded_through: string | null;
          backfilled_from: string | null;
          last_error: string | null;
          last_attempt_at: Date | null;
        }>(
          `SELECT source_id, loaded_through::text AS loaded_through, backfilled_from::text AS backfilled_from, last_error, last_attempt_at
             FROM analytics_meta.source_watermark ${sourceIds ? "WHERE source_id = ANY($1::int[])" : ""}`,
          sourceIds ? [sourceIds] : [],
        )
      ).rows,
  );
  return new Map(
    rows.map((r) => [
      r.source_id,
      { loadedThrough: r.loaded_through, backfilledFrom: r.backfilled_from, lastError: r.last_error, lastAttemptAt: r.last_attempt_at },
    ]),
  );
}

/**
 * The dead-man ping for the nightly fetch: only when enough planned sources
 * are loaded through their nightly window's end. Throws otherwise (no ping).
 */
export async function runFreshnessCheck(now = new Date()): Promise<FreshnessReport> {
  const sources = await listPlanSources();
  const expected = expectedLoadedThrough(sources, now, getOutboundMode());
  const min = Number(process.env.ANALYTICS_FRESHNESS_MIN_SHARE);
  const maxSkip = Number(process.env.ANALYTICS_FRESHNESS_MAX_SKIP_SHARE);
  const report = freshnessReport(expected, await readWatermarks(), min > 0 && min <= 1 ? min : DEFAULT_FRESHNESS_MIN_SHARE, {
    kinds: new Map(sources.map((s) => [s.sourceId, s.kind])),
    maxSkipShare: maxSkip >= 0 && maxSkip <= 1 && process.env.ANALYTICS_FRESHNESS_MAX_SKIP_SHARE ? maxSkip : DEFAULT_FRESHNESS_MAX_SKIP_SHARE,
  });
  if (!report.ok) {
    const skips = report.skipFailures.map((f) => `${f.kind} ${f.skipped}/${f.of} login-skipped`).join("; ");
    throw new Error(
      `analytics not fresh: ${report.fresh} of ${report.expected - report.loginSkipped} sources loaded ` +
        `(${(report.share * 100).toFixed(1)}%)${skips ? `; ${skips}` : ""}; stale: ${report.stale.slice(0, 20).join(", ")}${report.stale.length > 20 ? ", …" : ""}`,
    );
  }
  return report;
}

interface BackfillJob extends BackfillCandidate, BackfillPlan {}

/** Sources whose history doesn't yet reach the target. */
export async function backfillCandidates(now = new Date()): Promise<BackfillJob[]> {
  const mode = getOutboundMode();
  const sources = await listPlanSources();
  const wm = await readWatermarks();
  const out: BackfillJob[] = [];
  for (const s of sources) {
    if (!agencyHasAnalytics(s.agency)) continue;
    for (const fetcher of KIND_FETCHERS[s.kind]) {
      if (!fetcherAllowed(fetcher, mode)) continue;
      const target = backfillTarget(now, s, fetcher);
      if (!target) continue;
      const oldest = wm.get(s.sourceId)?.backfilledFrom ?? null;
      if (oldest && oldest <= target) continue;
      const key = `${s.sourceId}-${fetcher}`;
      if ((pausedUntil.get(key) ?? 0) > now.getTime()) continue;
      const end = addDays(sourceToday(now, s), -FINALITY_LAG_DAYS[fetcher]);
      out.push({ key, sourceId: s.sourceId, fetcher, target, end, chunkDays: BACKFILL_CHUNK_DAYS[fetcher] ?? 7 });
    }
  }
  return out;
}

/** Sources whose backfill stopped on a failure wait (a day, or until their quota's retry time). */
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
    // One source's row, not the whole table (Phase C review M-6).
    oldestLoaded: async () => (await readWatermarks([job.sourceId])).get(job.sourceId)?.backfilledFrom ?? null,
    runWindow: async (from, to) => {
      const data: FetchJobData = { sourceId: job.sourceId, fetcher: job.fetcher, from, to, runKind: "backfill", planDay };
      try {
        last = await runFetchJob(data, `${fetchJobId(data)}-backfill`);
      } catch (err) {
        last = { status: "failed", reason: (err as Error).message };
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

async function beat<T>(name: string, fn: () => Promise<T>, detail: (v: T) => string, ping = true): Promise<void> {
  try {
    const v = await fn();
    recordBeat(name, true, detail(v));
    if (ping) await heartbeat(name);
  } catch (err) {
    console.error(`[analytics] ${name} failed:`, err);
    recordBeat(name, false, err instanceof Error ? err.message : String(err));
  }
}

let started: { mode: "fetch-only" | "full" } | null = null;

/**
 * Start the analytics worker and its cron jobs. "fetch-only" (pre-launch:
 * OUTBOUND_MODE=off + ANALYTICS_FETCH=on) = worker, nightly plan, freshness
 * check, backfill; "full" (live) adds the partition monitor, retention, month
 * close and weekly ANALYZE. Heartbeats: analytics-fetch (from the freshness
 * check, not the plan), analytics-partitions, analytics-retention,
 * analytics-vacuum, analytics-analyze.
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
  // The plan only queues work: recorded, but the dead-man ping waits for the freshness check.
  cron.schedule(
    CRON.nightly,
    () => beat("analytics-plan", () => runNightlyPlan(), (r) => `jobs=${r.jobs} added=${r.added} merged=${r.merged} running=${r.skipped}`, false),
    utc,
  );
  cron.schedule(
    CRON.freshness,
    () => beat("analytics-fetch", () => runFreshnessCheck(), (r) => `fresh=${r.fresh}/${r.expected - r.loginSkipped} loginSkipped=${r.loginSkipped}`),
    utc,
  );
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
