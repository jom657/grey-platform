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
import { publishBackfillSnapshot, setBackfillKick } from "./backfill-kick";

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
  // Weekly 30: a disputed lead can be credited weeks later (Jom, 2026-12-05).
  lsa: { nightly: 7, weekly: 30 },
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
 * Days of history fetched on first connect (design §6 said 13–16 months). Jom, 2026-12-05: 90 days, so 30-day
 * windows have a previous period (All clients Overview spec), LSA and Business Profile included. Sources not listed get none beyond their nightly window.
 */
export const BACKFILL_DAYS: Partial<Record<FetcherName, number>> = { gsc: 90, ga4: 90, ads: 90, "fb-ads": 90, lsa: 90, gbp: 90 };

/**
 * Days per backfill window. Ads and Facebook fetch a window in one request per
 * query; Search Console and GA4 stay one request per day (§5 top-N), so their
 * windows are a week (one load transaction per week).
 */
export const BACKFILL_CHUNK_DAYS: Partial<Record<FetcherName, number>> = { gsc: 7, ga4: 7, ads: 30, "fb-ads": 30, lsa: 30, gbp: 30 };

/** Search Console reports in Pacific Time (design §4.3). */
export const GSC_TIME_ZONE = "America/Los_Angeles";

export const BACKFILL_MAX_CONCURRENT = 2;
/**
 * Hours backfills may run, server UTC, "HH:MM-HH:MM" (may wrap midnight). Override: ANALYTICS_BACKFILL_HOURS.
 * Default all day. 90 days is not tiny (Search Console fetches 2 requests per day and GA4 6, so ~180 / ~540
 * requests per source, spread by the per-login rate limits; Ads, Facebook, LSA and Business Profile fetch a
 * 30-day window per request), but a newly linked source starts filling in right away (Jom, 2026-12-05; it was 01:00-06:00 for 16 months of history).
 */
export const DEFAULT_BACKFILL_HOURS = "00:00-24:00";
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
 * starts candidates while slots are free and the gate is open; when one
 * finishes, the next starts at once (no wait for the 10-minute tick). Ticks
 * never overlap: one asked for while another runs is done right after it.
 * `publish` gets what's loading and what's waiting after every tick (the Data
 * sources card shows it). Single Railway instance, so an in-process count is global.
 */
export class BackfillRunner<C extends BackfillCandidate = BackfillCandidate> {
  private readonly active = new Map<string, Promise<void>>();
  private ticking: Promise<string[]> | null = null;
  private again = false;
  constructor(
    private readonly deps: {
      max?: number;
      gateOpen: () => Promise<boolean>;
      candidates: () => Promise<C[]>;
      run: (c: C) => Promise<void>;
      publish?: (running: string[], queued: string[]) => void;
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

  /** Resolves once no tick is running (tests). */
  async idle(): Promise<void> {
    while (this.ticking) await this.ticking.catch(() => {});
  }

  async tick(): Promise<string[]> {
    if (this.ticking) {
      this.again = true;
      return [];
    }
    const run = (async () => {
      const started: string[] = [];
      do {
        this.again = false;
        started.push(...(await this.fill()));
      } while (this.again);
      return started;
    })();
    this.ticking = run;
    try {
      return await run;
    } finally {
      this.ticking = null;
    }
  }

  private async fill(): Promise<string[]> {
    const max = this.deps.max ?? BACKFILL_MAX_CONCURRENT;
    // Full and nobody watching the queue: nothing to do until a slot frees.
    if (this.active.size >= max && !this.deps.publish) return [];
    const open = await this.deps.gateOpen();
    if (!open && !this.deps.publish) return [];
    const list = await this.deps.candidates();
    const started: string[] = [];
    if (open) {
      for (const c of list) {
        if (this.active.size >= max) break;
        if (this.active.has(c.key)) continue;
        const p = this.deps
          .run(c)
          .catch((err) => console.error(`[analytics-backfill] ${c.key} failed:`, (err as Error).message))
          .finally(() => {
            this.active.delete(c.key);
            // A slot is free: start the next one now.
            void this.tick().catch((err) => console.error("[analytics-backfill] refill failed:", (err as Error).message));
          });
        this.active.set(c.key, p);
        started.push(c.key);
      }
    }
    this.deps.publish?.(
      this.running(),
      list.filter((c) => !this.active.has(c.key)).map((c) => c.key),
    );
    return started;
  }
}

/**
 * Take turns between agencies: one from each agency in turn, each agency's own
 * in its original order, so one agency onboarding 50 clients doesn't hold up
 * the next agency's first client.
 */
export function interleaveByAgency<T extends { agencyId?: string }>(items: T[]): T[] {
  const groups = new Map<string, T[]>();
  for (const it of items) {
    const k = it.agencyId ?? "";
    const list = groups.get(k);
    if (list) list.push(it);
    else groups.set(k, [it]);
  }
  const lists = [...groups.values()];
  const out: T[] = [];
  for (let i = 0; out.length < items.length; i++) for (const l of lists) if (i < l.length) out.push(l[i]);
  return out;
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

interface BackfillJob extends BackfillCandidate, BackfillPlan {
  clientAccountId?: string;
  agencyId?: string;
  clientName?: string;
  kind?: SourceKind;
}

/**
 * Fetchers that share their source with another: LSA rides on the Ads
 * account's source, whose watermark moves with the Ads loads. Their backfill
 * progress is read from their own successful runs instead.
 */
export const SHARED_SOURCE_FETCHERS: ReadonlySet<FetcherName> = new Set<FetcherName>(["lsa"]);

/** The oldest day each source has loaded for one fetcher, from its successful runs (job ids `af-<source>-<fetcher>[-…]`). */
export async function oldestLoadedByRuns(sourceIds: number[], fetcher: FetcherName): Promise<Map<number, string>> {
  if (sourceIds.length === 0) return new Map();
  const { withWriter } = await import("./db");
  const rows = await withWriter(
    async (q) =>
      (
        await q.query<{ source_id: number; oldest: string | null }>(
          `SELECT r.source_id, MIN(r.window_start)::text AS oldest
             FROM analytics_meta.fetch_run r
             JOIN analytics_meta.source s ON s.client_key = r.client_key AND s.source_id = r.source_id
            WHERE r.source_id = ANY($1::int[]) AND r.status = 'succeeded'
              AND (r.job_id = 'af-' || r.source_id || '-' || $2 OR r.job_id LIKE 'af-' || r.source_id || '-' || $2 || '-%')
            GROUP BY r.source_id`,
          [sourceIds, fetcher],
        )
      ).rows,
  );
  return new Map(rows.filter((r) => r.oldest).map((r) => [r.source_id, r.oldest!]));
}

async function oldestLoadedFor(sourceId: number, fetcher: FetcherName): Promise<string | null> {
  if (SHARED_SOURCE_FETCHERS.has(fetcher)) return (await oldestLoadedByRuns([sourceId], fetcher)).get(sourceId) ?? null;
  return (await readWatermarks([sourceId])).get(sourceId)?.backfilledFrom ?? null;
}

/** Sources whose history doesn't yet reach the target (optionally one client's). */
export async function backfillCandidates(now = new Date(), opts: { clientAccountId?: string } = {}): Promise<BackfillJob[]> {
  const mode = getOutboundMode();
  const sources = (await listPlanSources()).filter((s) => !opts.clientAccountId || s.clientAccountId === opts.clientAccountId);
  const wm = await readWatermarks(sources.map((s) => s.sourceId));
  const shared = new Map<FetcherName, Map<number, string>>();
  for (const f of SHARED_SOURCE_FETCHERS) {
    const ids = sources.filter((s) => KIND_FETCHERS[s.kind].includes(f)).map((s) => s.sourceId);
    shared.set(f, await oldestLoadedByRuns(ids, f));
  }
  const out: BackfillJob[] = [];
  for (const s of sources) {
    if (!agencyHasAnalytics(s.agency)) continue;
    for (const fetcher of KIND_FETCHERS[s.kind]) {
      if (!fetcherAllowed(fetcher, mode)) continue;
      const target = backfillTarget(now, s, fetcher);
      if (!target) continue;
      const oldest = SHARED_SOURCE_FETCHERS.has(fetcher)
        ? (shared.get(fetcher)?.get(s.sourceId) ?? null)
        : (wm.get(s.sourceId)?.backfilledFrom ?? null);
      if (oldest && oldest <= target) continue;
      const key = `${s.sourceId}-${fetcher}`;
      if ((pausedUntil.get(key) ?? 0) > now.getTime()) continue;
      const end = addDays(sourceToday(now, s), -FINALITY_LAG_DAYS[fetcher]);
      out.push({
        key,
        sourceId: s.sourceId,
        fetcher,
        target,
        end,
        chunkDays: BACKFILL_CHUNK_DAYS[fetcher] ?? 7,
        clientAccountId: s.clientAccountId,
        agencyId: s.agencyId,
        clientName: s.clientName,
        kind: s.kind,
      });
    }
  }
  return interleaveByAgency(out);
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

/** Only the disk check (the analytics:backfill command runs whenever it's started). */
async function diskGateOpen(): Promise<boolean> {
  const { diskCheck } = await import("./maintenance");
  const disk = await diskCheck();
  if (disk.red) console.warn(`[analytics-backfill] paused: ${disk.detail}`);
  return !disk.red;
}

async function runOneBackfill(
  job: BackfillJob,
  opts: { gateOpen?: () => Promise<boolean>; onWindow?: (from: string, to: string, out: DayOutcome) => void } = {},
): Promise<void> {
  const { runFetchJob } = await import("./fetch-worker");
  const planDay = new Date().toISOString().slice(0, 10);
  let last: DayOutcome | null = null;
  try {
    await runBackfill(job, {
      gateOpen: opts.gateOpen ?? (() => backfillGateOpen()),
      ensurePartitions: (from) => ensurePartitions(from),
      // One source's row, not the whole table (Phase C review M-6); LSA from its own runs.
      oldestLoaded: () => oldestLoadedFor(job.sourceId, job.fetcher),
      runWindow: async (from, to) => {
        const data: FetchJobData = { sourceId: job.sourceId, fetcher: job.fetcher, from, to, runKind: "backfill", planDay };
        try {
          last = await runFetchJob(data, `${fetchJobId(data)}-backfill`);
        } catch (err) {
          last = { status: "failed", reason: (err as Error).message };
        }
        opts.onWindow?.(from, to, last);
        return last;
      },
    });
  } catch (err) {
    // e.g. partitions or the database: try again in an hour, not in a refill loop.
    pausedUntil.set(job.key, Date.now() + 3600_000);
    throw err;
  }
  const outcome = last as DayOutcome | null;
  if (outcome?.status === "deferred") {
    // The source's quota is spent: resume after its retry time.
    pausedUntil.set(job.key, outcome.retryAt.getTime());
  } else if (outcome && outcome.status !== "loaded") {
    // Don't hammer a failing source every 10 minutes: retry after a day.
    pausedUntil.set(job.key, Date.now() + 20 * 3600_000);
  } else {
    // Nothing fetched, or loaded but still short of the target (the gate closed
    // part-way, or a window that didn't move the watermark): wait an hour rather
    // than let the finish-then-refill loop pick it straight up again.
    const oldest = outcome ? await oldestLoadedFor(job.sourceId, job.fetcher) : null;
    if (!outcome || !oldest || oldest > job.target) pausedUntil.set(job.key, Date.now() + 3600_000);
  }
}

export type BackfillNowResult = { jobs: number; loaded: number; failed: number };

/**
 * Every pending backfill, now (the `analytics:backfill` command): one source
 * and fetcher at a time, ignoring the hours window but not the disk check.
 * Re-runnable: a source whose history already reaches the target is skipped.
 */
export async function runBackfillsNow(opts: { clientAccountId?: string; log?: (line: string) => void; now?: Date } = {}): Promise<BackfillNowResult> {
  const log = opts.log ?? ((l: string) => console.log(l));
  if (!(await diskGateOpen())) {
    log("Paused: the database disk check is red (ANALYTICS_BACKFILL_MAX_DB_GB). Nothing fetched.");
    return { jobs: 0, loaded: 0, failed: 0 };
  }
  const jobs = await backfillCandidates(opts.now ?? new Date(), { clientAccountId: opts.clientAccountId });
  const result: BackfillNowResult = { jobs: jobs.length, loaded: 0, failed: 0 };
  for (const job of jobs) {
    log(`${job.clientName ?? job.clientAccountId ?? "?"} · ${job.kind ?? "?"} ${job.fetcher} (source ${job.sourceId}): back to ${job.target}`);
    let ok = true;
    await runOneBackfill(job, {
      gateOpen: diskGateOpen,
      onWindow: (from, to, out) => {
        if (out.status === "loaded") log(`  ${from} to ${to}: loaded ${out.rows} rows`);
        else {
          ok = false;
          log(`  ${from} to ${to}: ${out.status}${"reason" in out ? `: ${out.reason}` : ` until ${out.retryAt.toISOString()}`}`);
        }
      },
    });
    if (ok) result.loaded++;
    else result.failed++;
  }
  return result;
}

let backfillRunner: BackfillRunner<BackfillJob> | null = null;

export function getBackfillRunner(): BackfillRunner<BackfillJob> {
  return (backfillRunner ??= new BackfillRunner<BackfillJob>({
    max: BACKFILL_MAX_CONCURRENT,
    gateOpen: () => backfillGateOpen(),
    candidates: () => backfillCandidates(),
    run: (c) => runOneBackfill(c),
    publish: publishBackfillSnapshot,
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

let started: { mode: "fetch-only" | "full" | "backfill-only" } | null = null;

function tickBackfill(): void {
  void getBackfillRunner()
    .tick()
    .then((s) => s.length && console.log(`[analytics-backfill] started ${s.join(", ")}`))
    .catch((err) => console.error("[analytics-backfill] tick failed:", (err as Error).message));
}

/**
 * A source was just linked to a client: start its backfill now instead of at
 * the next 10-minute tick (registered as the kick in ./backfill-kick once
 * backfills run in this process). A running backfill or full slots just wait.
 */
export function kickBackfill(): void {
  if (started) tickBackfill();
}

/**
 * Start the analytics worker and its cron jobs. "fetch-only" (pre-launch:
 * OUTBOUND_MODE=off + ANALYTICS_FETCH=on) = worker, nightly plan, freshness
 * check, backfill; "full" (live) adds the partition monitor, retention, month
 * close and weekly ANALYZE. Heartbeats: analytics-fetch (from the freshness
 * check, not the plan), analytics-partitions, analytics-retention,
 * analytics-vacuum, analytics-analyze.
 */
export async function startAnalyticsJobs(opts: { mode: "fetch-only" | "full" | "backfill-only" }): Promise<void> {
  if (started) return;
  started = opts;
  setBackfillKick(kickBackfill);
  const utc = { timezone: "UTC" };
  if (opts.mode === "backfill-only") {
    // ANALYTICS_FETCH=backfill: history for newly linked sources only. No worker,
    // no nightly plan, no freshness check (backfills call the fetcher directly).
    cron.schedule(CRON.backfill, tickBackfill, utc);
    tickBackfill();
    console.log("[analytics] backfill-only schedule started");
    return;
  }
  const { startAnalyticsFetchWorker } = await import("./fetch-worker");
  const worker = await startAnalyticsFetchWorker();
  worker.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code !== "ECONNREFUSED" && err.code !== "ENOTFOUND") console.error("[analytics-fetch] worker error:", err.message);
  });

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
  cron.schedule(CRON.backfill, tickBackfill, utc);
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
  setBackfillKick(null);
  backfillRunner = null;
  pausedUntil.clear();
}
