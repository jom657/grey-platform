// The analytics-fetch queue and worker (analytics store design §6; Task C5).
//
// One job = one (source, fetcher, day): fetchDay (C4) → loadWindow (C3) for each
// table it fills. loadWindow records the succeeded fetch_run rows inside its own
// transaction; a failure is recorded here, on a fresh writer connection, after
// that transaction has rolled back.
//
//   login refused (ClientLoginError / SourceLoginError: not_connected, broken,
//   feature_off)  → recorded, skipped, no retry (BROKEN was marked by the fetcher)
//   quota spent   → recorded, deferred to the source's retry time
//   anything else → recorded, rethrown: BullMQ retries with exponential backoff
//
// HighLevel is fetched only in live (its tokens connect at switch-over).
// Without Redis the jobs run inline, one at a time, in local development only.
import { DelayedError, Queue, Worker, type Job } from "bullmq";
import { ClientLoginError } from "@/lib/platform/client-login";
import { getOutboundMode, type OutboundMode } from "@/lib/platform/outbound";
import { redisMissingInProduction } from "@/lib/platform/redis-config";
import type { LoadWindowInput, LoadWindowResult } from "./load";
import { Ga4QuotaExhaustedError } from "./fetch/rate-limit";
import { FetchQuotaError, SourceLoginError, loadInputsFor, type FetchDayResult, type SourceRow } from "./fetch/types";
import { fetchJobId, fetcherAllowed, type DayOutcome, type FetchJobData, type RunKind } from "./jobs";

export const FETCH_QUEUE = "analytics-fetch";
/** Writer pool is 4: 2 for this worker, 2 for backfills. */
export const FETCH_CONCURRENCY = 2;
export const FETCH_ATTEMPTS = 4;

export interface FailureRecord {
  sourceId: number;
  fetcher: string;
  day: string;
  runKind: RunKind;
  jobId: string;
  error: string;
}

export interface FetchJobDeps {
  loadSource: (sourceId: number) => Promise<SourceRow | null>;
  fetch: (source: SourceRow, day: string, fetcher: string) => Promise<FetchDayResult>;
  load: (input: LoadWindowInput) => Promise<LoadWindowResult>;
  recordFailure: (f: FailureRecord) => Promise<void>;
  outboundMode: () => OutboundMode;
}

export type FetchErrorClass = { kind: "login"; code: string } | { kind: "quota"; retryAt: Date } | { kind: "transient" };

export function classifyFetchError(err: unknown): FetchErrorClass {
  if (err instanceof ClientLoginError || err instanceof SourceLoginError) return { kind: "login", code: err.code };
  if (err instanceof FetchQuotaError || err instanceof Ga4QuotaExhaustedError) return { kind: "quota", retryAt: err.retryAt };
  return { kind: "transient" };
}

const defaultDeps: FetchJobDeps = {
  loadSource: async (id) => (await import("./fetch/login")).loadSourceRow(id),
  fetch: async (s, day, f) => (await import("./fetch")).fetchSourceDay(s, day, f),
  load: async (input) => (await import("./load")).loadWindow(input),
  recordFailure: (f) => recordFetchFailure(f),
  outboundMode: getOutboundMode,
};

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** One (source, fetcher, day). Throws only for transient errors (to be retried). */
export async function runFetchJob(data: FetchJobData, jobId: string, deps: FetchJobDeps = defaultDeps): Promise<DayOutcome> {
  const source = await deps.loadSource(data.sourceId);
  if (!source) return { status: "skipped", reason: "source gone" };
  if (!source.active) return { status: "skipped", reason: "source inactive" };
  if (!fetcherAllowed(data.fetcher, deps.outboundMode())) return { status: "skipped", reason: "highlevel only in live" };

  const record = async (error: string) => {
    try {
      await deps.recordFailure({ sourceId: data.sourceId, fetcher: data.fetcher, day: data.day, runKind: data.runKind, jobId, error });
    } catch (e) {
      console.error(`[analytics-fetch] could not record the failure of ${jobId}:`, message(e));
    }
  };

  try {
    const result = await deps.fetch(source, data.day, data.fetcher);
    let rows = 0;
    for (const input of loadInputsFor(source.sourceId, data.day, result)) {
      rows += (await deps.load({ ...input, runKind: data.runKind, jobId })).rows;
    }
    return { status: "loaded", rows };
  } catch (err) {
    const c = classifyFetchError(err);
    if (c.kind === "login") {
      await record(`${data.fetcher}: login ${c.code}`);
      return { status: "skipped", reason: `login ${c.code}` };
    }
    if (c.kind === "quota") {
      await record(`${data.fetcher}: quota spent, retry after ${c.retryAt.toISOString()}`);
      return { status: "deferred", retryAt: c.retryAt };
    }
    await record(`${data.fetcher}: ${message(err)}`);
    throw err;
  }
}

/** fetch_run (failed) + watermark last_error, outside any load transaction. */
export async function recordFetchFailure(f: FailureRecord): Promise<void> {
  const { withWriter } = await import("./db");
  const error = f.error.slice(0, 1000);
  await withWriter(async (q) => {
    await q.query(
      `INSERT INTO analytics_meta.fetch_run
         (client_key, source_id, job_id, run_kind, window_start, window_end, status, error, finished_at)
       SELECT s.client_key, s.source_id, $2, $3, $4::date, $4::date, 'failed', $5, now()
         FROM analytics_meta.source s WHERE s.source_id = $1`,
      [f.sourceId, f.jobId, f.runKind, f.day, error],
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

let queue: Queue<FetchJobData> | null = null;

/** The shared Redis connection, imported lazily: agents/queue builds its own queues on import. */
async function redis() {
  return (await import("@/lib/agents/queue")).getRedisConnection();
}

export async function getFetchQueue(): Promise<Queue<FetchJobData>> {
  const connection = await redis();
  return (queue ??= new Queue<FetchJobData>(FETCH_QUEUE, {
    connection,
    defaultJobOptions: {
      attempts: FETCH_ATTEMPTS,
      backoff: { type: "exponential", delay: 60_000, jitter: 0.5 },
      removeOnComplete: { age: 86_400, count: 10_000 },
      removeOnFail: { age: 7 * 86_400 },
    },
  }));
}

let inlineChain: Promise<unknown> = Promise.resolve();

/** Queue the jobs. Without Redis: inline, sequential, local development only. */
export async function enqueueFetchJobs(jobs: FetchJobData[]): Promise<void> {
  if (jobs.length === 0) return;
  try {
    for (let i = 0; i < jobs.length; i += 500) {
      await (await getFetchQueue()).addBulk(jobs.slice(i, i + 500).map((data) => ({ name: data.fetcher, data, opts: { jobId: fetchJobId(data) } })));
    }
  } catch (err) {
    if (process.env.NODE_ENV === "production" || redisMissingInProduction()) {
      throw new Error(`analytics-fetch queue unavailable (${message(err)}); not running inline in production`);
    }
    console.warn(`[analytics-fetch] queue unavailable, running ${jobs.length} jobs inline (dev):`, message(err));
    inlineChain = inlineChain.then(async () => {
      for (const data of jobs) {
        await runFetchJob(data, fetchJobId(data)).catch((e) => console.error("[analytics-fetch] inline job failed:", message(e)));
      }
    });
  }
}

export async function startAnalyticsFetchWorker(): Promise<Worker<FetchJobData>> {
  const connection = await redis();
  const worker = new Worker<FetchJobData>(
    FETCH_QUEUE,
    async (job: Job<FetchJobData>, token?: string) => {
      const out = await runFetchJob(job.data, job.id ?? fetchJobId(job.data));
      if (out.status === "deferred") {
        await job.moveToDelayed(out.retryAt.getTime(), token);
        throw new DelayedError();
      }
      return out;
    },
    { connection, concurrency: FETCH_CONCURRENCY },
  );
  worker.on("failed", (job, err) => {
    if (err instanceof DelayedError) return;
    console.error(`[analytics-fetch] ${job?.id ?? "?"} failed (attempt ${job?.attemptsMade ?? "?"}):`, err.message);
  });
  return worker;
}
