// The analytics-fetch queue and worker (analytics store design §6; Task C5,
// Phase C review fixes).
//
// One job = one (source, fetcher, window), job id `af-<source>-<fetcher>`
// (stable, so a night's job replaces or dedupes the previous unfinished one).
// The window is fetched once (one request per query for range APIs, day by day
// only where §5 requires it), then every table it fills is loaded in ONE
// transaction (loadWindows), which also records the succeeded fetch_run rows.
// A failure is recorded here, on a fresh writer connection, after that
// transaction rolled back:
//
//   login refused (ClientLoginError / SourceLoginError: not_connected, broken,
//   feature_off; SourceAccessError: this property refused)
//                 → recorded as `skipped`, no retry
//   quota (AdsQuotaPausedError, Ga4QuotaExhaustedError, FetchQuotaError)
//                 → moved to the source's retry time, no attempt used, not recorded
//   unexpected response shape → recorded as `failed`, no retry (same shape again)
//   anything else → rethrown: BullMQ retries with exponential backoff; recorded
//                   as `failed` on the last attempt only
//
// HighLevel is fetched only in live (its tokens connect at switch-over).
// Without Redis the jobs run inline, one at a time, in local development only.
import { DelayedError, Queue, Worker, type Job } from "bullmq";
import { AdsQuotaPausedError } from "@/lib/lsa/ads-api";
import { ClientLoginError } from "@/lib/platform/client-login";
import { getOutboundMode, type OutboundMode } from "@/lib/platform/outbound";
import { redisMissingInProduction } from "@/lib/platform/redis-config";
import type { LoadWindowInput, LoadWindowResult } from "./load";
import { Ga4QuotaExhaustedError } from "./fetch/rate-limit";
import {
  FetchQuotaError,
  SourceAccessError,
  SourceLoginError,
  UnexpectedShapeError,
  loadInputsForWindow,
  type FetchDayResult,
  type SourceRow,
} from "./fetch/types";
import { fetchJobId, fetcherAllowed, mergeJobWindows, type DayOutcome, type FetchJobData, type RunKind } from "./jobs";

export const FETCH_QUEUE = "analytics-fetch";
export const FETCH_ATTEMPTS = 4;

/**
 * Jobs in flight. Most of a job's time is spent waiting on the source APIs
 * (rate-limited per credential in-process), so this is set well above the
 * writer pool; the loads themselves are limited by LOAD_SLOTS. See the C5 fix
 * report for the nightly estimate behind 8. Override: ANALYTICS_FETCH_CONCURRENCY.
 */
export function fetchConcurrency(env = process.env): number {
  const n = Number(env.ANALYTICS_FETCH_CONCURRENCY);
  return Number.isInteger(n) && n > 0 && n <= 32 ? n : 8;
}

/** Load transactions at once: the writer pool is 4 (operations §5.3); keep one free for backfill and maintenance. */
export const LOAD_SLOTS = 3;

export interface FailureRecord {
  sourceId: number;
  fetcher: string;
  from: string;
  to: string;
  runKind: RunKind;
  jobId: string;
  status: "failed" | "skipped";
  error: string;
}

export interface FetchJobDeps {
  loadSource: (sourceId: number) => Promise<SourceRow | null>;
  fetch: (source: SourceRow, from: string, to: string, fetcher: string) => Promise<FetchDayResult>;
  load: (inputs: LoadWindowInput[]) => Promise<LoadWindowResult[]>;
  recordFailure: (f: FailureRecord) => Promise<void>;
  outboundMode: () => OutboundMode;
}

export type FetchErrorClass =
  | { kind: "login"; code: string }
  | { kind: "quota"; retryAt: Date }
  | { kind: "shape" }
  | { kind: "transient" };

export function classifyFetchError(err: unknown): FetchErrorClass {
  if (err instanceof ClientLoginError || err instanceof SourceLoginError || err instanceof SourceAccessError) {
    return { kind: "login", code: err.code };
  }
  if (err instanceof AdsQuotaPausedError) return { kind: "quota", retryAt: err.until };
  if (err instanceof FetchQuotaError || err instanceof Ga4QuotaExhaustedError) return { kind: "quota", retryAt: err.retryAt };
  if (err instanceof UnexpectedShapeError) return { kind: "shape" };
  return { kind: "transient" };
}

/** A small in-process semaphore: waits (no timeout) instead of failing on the pool's 5 s connect timeout. */
class Slots {
  private free: number;
  private readonly waiting: (() => void)[] = [];
  constructor(n: number) {
    this.free = n;
  }
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.free > 0) this.free--;
    else await new Promise<void>((resolve) => this.waiting.push(resolve));
    try {
      return await fn();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.free++;
    }
  }
}
const loadSlots = new Slots(LOAD_SLOTS);

const defaultDeps: FetchJobDeps = {
  loadSource: async (id) => (await import("./fetch/login")).loadSourceRow(id),
  fetch: async (s, from, to, f) => (await import("./fetch")).fetchSourceWindow(s, from, to, f),
  load: async (inputs) => {
    const { loadWindows } = await import("./load");
    return loadSlots.run(() => loadWindows(inputs));
  },
  recordFailure: (f) => recordFetchFailure(f),
  outboundMode: getOutboundMode,
};

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * One (source, fetcher, window). Throws only for transient errors (to be
 * retried); `final` = this is the last attempt, so a transient failure is recorded.
 */
export async function runFetchJob(
  data: FetchJobData,
  jobId: string,
  deps: FetchJobDeps = defaultDeps,
  attempt: { final: boolean } = { final: true },
): Promise<DayOutcome> {
  const source = await deps.loadSource(data.sourceId);
  if (!source) return { status: "skipped", reason: "source gone" };
  if (!source.active) return { status: "skipped", reason: "source inactive" };
  if (!fetcherAllowed(data.fetcher, deps.outboundMode())) {
    return { status: "skipped", reason: data.fetcher === "ghl" ? "highlevel only in live" : `${data.fetcher} paused` };
  }

  const record = async (status: FailureRecord["status"], error: string) => {
    try {
      await deps.recordFailure({
        sourceId: data.sourceId,
        fetcher: data.fetcher,
        from: data.from,
        to: data.to,
        runKind: data.runKind,
        jobId,
        status,
        error,
      });
    } catch (e) {
      console.error(`[analytics-fetch] could not record the failure of ${jobId}:`, message(e));
    }
  };

  try {
    const result = await deps.fetch(source, data.from, data.to, data.fetcher);
    const inputs = loadInputsForWindow(source.sourceId, data.from, data.to, result).map((i) => ({ ...i, runKind: data.runKind, jobId }));
    const loaded = await deps.load(inputs);
    return { status: "loaded", rows: loaded.reduce((a, r) => a + r.rows, 0) };
  } catch (err) {
    const c = classifyFetchError(err);
    if (c.kind === "login") {
      await record("skipped", `${data.fetcher}: login ${c.code}: ${message(err)}`);
      return { status: "skipped", reason: `login ${c.code}` };
    }
    if (c.kind === "quota") return { status: "deferred", retryAt: c.retryAt };
    if (c.kind === "shape") {
      await record("failed", `${data.fetcher}: ${message(err)}`);
      return { status: "failed", reason: message(err) };
    }
    if (attempt.final) await record("failed", `${data.fetcher}: ${message(err)}`);
    throw err;
  }
}

/** fetch_run (failed / skipped) + watermark last_error, outside any load transaction. */
export async function recordFetchFailure(f: FailureRecord): Promise<void> {
  const { withWriter } = await import("./db");
  const error = f.error.slice(0, 1000);
  await withWriter(async (q) => {
    await q.query(
      `INSERT INTO analytics_meta.fetch_run
         (client_key, source_id, job_id, run_kind, window_start, window_end, status, error, finished_at)
       SELECT s.client_key, s.source_id, $2, $3, $4::date, $5::date, $6, $7, now()
         FROM analytics_meta.source s WHERE s.source_id = $1`,
      [f.sourceId, f.jobId, f.runKind, f.from, f.to, f.status, error],
    );
    await q.query(
      `INSERT INTO analytics_meta.source_watermark (client_key, source_id, last_attempt_at, last_error, updated_at)
       SELECT s.client_key, s.source_id, now(), $2, now() FROM analytics_meta.source s WHERE s.source_id = $1
       ON CONFLICT (client_key, source_id)
       DO UPDATE SET last_attempt_at = now(), last_error = EXCLUDED.last_error, updated_at = now()`,
      [f.sourceId, error],
    );
  });
}

// ── Queue ───────────────────────────────────────────────────────────────────

/** The parts of a BullMQ queue enqueueing needs (tests pass a fake). */
export interface FetchQueueLike {
  getJob(id: string): Promise<{ data: FetchJobData; getState(): Promise<string>; remove(): Promise<void> } | undefined | null>;
  add(name: string, data: FetchJobData, opts: { jobId: string }): Promise<unknown>;
}

let queue: Queue<FetchJobData> | null = null;

/** The shared Redis connection, imported lazily: agents/queue builds its own queues on import. */
async function redis() {
  return (await import("@/lib/agents/queue")).getRedisConnection();
}

/** The worker connection (waits out a Redis outage and resumes; final review I-1). */
async function workerRedis() {
  return (await import("@/lib/agents/queue")).getWorkerRedisConnection();
}

export async function getFetchQueue(): Promise<Queue<FetchJobData>> {
  const connection = await redis();
  return (queue ??= new Queue<FetchJobData>(FETCH_QUEUE, {
    connection,
    defaultJobOptions: {
      attempts: FETCH_ATTEMPTS,
      backoff: { type: "exponential", delay: 60_000, jitter: 0.5 },
      // Finished jobs leave the queue so the stable id can be reused tomorrow;
      // the history is fetch_run.
      removeOnComplete: true,
      removeOnFail: true,
    },
  }));
}

const PENDING = new Set(["waiting", "delayed", "prioritized", "waiting-children", "paused"]);

/**
 * Queue one job per (source, fetcher). If last night's job for the same key is
 * still waiting, it is replaced by one covering both windows; if it is running,
 * tonight's is dropped (the running one finishes, tomorrow's covers the rest).
 */
export async function enqueueFetchJobs(jobs: FetchJobData[], q?: FetchQueueLike): Promise<{ added: number; merged: number; skipped: number }> {
  const counts = { added: 0, merged: 0, skipped: 0 };
  if (jobs.length === 0) return counts;
  let target: FetchQueueLike;
  try {
    target = q ?? ((await getFetchQueue()) as unknown as FetchQueueLike);
    for (const data of jobs) {
      const id = fetchJobId(data);
      const existing = await target.getJob(id);
      let next = data;
      if (existing) {
        const state = await existing.getState();
        if (state === "active") {
          counts.skipped++;
          continue;
        }
        try {
          await existing.remove();
        } catch {
          // A worker locked it between getState() and remove(): it is running
          // now, so treat it as active. One job never aborts the plan (N-1).
          counts.skipped++;
          continue;
        }
        if (PENDING.has(state)) {
          next = mergeJobWindows(existing.data, data);
          counts.merged++;
        }
      }
      await target.add(data.fetcher, next, { jobId: id });
      counts.added++;
    }
    return counts;
  } catch (err) {
    if (q || process.env.NODE_ENV === "production" || redisMissingInProduction()) {
      throw new Error(`analytics-fetch queue unavailable (${message(err)}); not running inline in production`);
    }
    console.warn(`[analytics-fetch] queue unavailable, running ${jobs.length} jobs inline (dev):`, message(err));
    inlineChain = inlineChain.then(async () => {
      for (const data of jobs) {
        await runFetchJob(data, fetchJobId(data)).catch((e) => console.error("[analytics-fetch] inline job failed:", message(e)));
      }
    });
    return { added: 0, merged: 0, skipped: 0 };
  }
}

let inlineChain: Promise<unknown> = Promise.resolve();

export async function startAnalyticsFetchWorker(): Promise<Worker<FetchJobData>> {
  const connection = await workerRedis();
  const worker = new Worker<FetchJobData>(
    FETCH_QUEUE,
    async (job: Job<FetchJobData>, token?: string) => {
      const final = job.attemptsMade + 1 >= (job.opts.attempts ?? FETCH_ATTEMPTS);
      const out = await runFetchJob(job.data, job.id ?? fetchJobId(job.data), defaultDeps, { final });
      if (out.status === "deferred") {
        await job.moveToDelayed(out.retryAt.getTime(), token);
        throw new DelayedError();
      }
      return out;
    },
    { connection, concurrency: fetchConcurrency() },
  );
  worker.on("failed", (job, err) => {
    if (err instanceof DelayedError) return;
    console.error(`[analytics-fetch] ${job?.id ?? "?"} failed (attempt ${job?.attemptsMade ?? "?"}):`, err.message);
  });
  return worker;
}
