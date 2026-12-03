// The analytics-fetch worker's job body (Task C5, Phase C review fixes). One
// job = one (source, fetcher, window): one window fetch, then every table it
// fills loaded in ONE transaction. fetch and load are mocked: no API is
// called and no database is touched.
import { AdsQuotaPausedError } from "@/lib/lsa/ads-api";
import { ClientLoginError } from "@/lib/platform/client-login";
import { SourceAccessError, SourceLoginError, UnexpectedShapeError, type FetchDayResult, type SourceRow } from "../fetch/types";
import { Ga4QuotaExhaustedError } from "../fetch/rate-limit";
import { classifyFetchError, enqueueFetchJobs, runFetchJob, type FetchJobDeps, type FetchQueueLike } from "../fetch-worker";
import type { FetchJobData } from "../jobs";

const SOURCE: SourceRow = {
  sourceId: 41,
  clientAccountId: "c1",
  agencyId: "a1",
  kind: "GOOGLE_GA",
  externalId: "123",
  timeZone: "UTC",
  currency: null,
  active: true,
  linkStatus: null,
};

const JOB: FetchJobData = { sourceId: 41, fetcher: "ga4", from: "2026-11-30", to: "2026-12-02", runKind: "nightly", planDay: "2026-12-03" };
const DAYS = ["2026-11-30", "2026-12-01", "2026-12-02"];

const RESULT: FetchDayResult = {
  table: "ga_channel_day",
  rows: [{ day: "2026-12-02", channel_name: "Organic Search", sessions: 3 }],
  totals: DAYS.map((day) => ({ day, sessions: 3 })),
  flags: {},
  also: [{ table: "ga_event_day", rows: [], totals: DAYS.map((day) => ({ day, sessions: 3 })) }],
};

type Mocked = { [K in keyof FetchJobDeps]: jest.Mock };
function deps(over: Partial<FetchJobDeps> = {}): Mocked {
  return {
    loadSource: jest.fn(async () => SOURCE),
    fetch: jest.fn(async () => RESULT),
    load: jest.fn(async (inputs: unknown[]) => inputs.map(() => ({ rows: 1, runId: 1 }))),
    recordFailure: jest.fn(async () => {}),
    outboundMode: jest.fn(() => "off"),
    ...over,
  } as unknown as Mocked;
}
const run = (d: Mocked, job = JOB, final = true) => runFetchJob(job, "job-1", d as unknown as FetchJobDeps, { final });

describe("runFetchJob", () => {
  it("fetches the window once and loads every table in one call (one transaction)", async () => {
    const d = deps();
    expect(await run(d)).toEqual({ status: "loaded", rows: 2 });
    expect(d.fetch).toHaveBeenCalledTimes(1);
    expect(d.fetch).toHaveBeenCalledWith(SOURCE, "2026-11-30", "2026-12-02", "ga4");
    expect(d.load).toHaveBeenCalledTimes(1);
    const inputs = d.load.mock.calls[0][0];
    expect(inputs.map((i: { table: string }) => i.table)).toEqual(["ga_channel_day", "ga_event_day"]);
    for (const input of inputs) {
      expect(input).toMatchObject({ sourceId: 41, from: "2026-11-30", to: "2026-12-02", runKind: "nightly", jobId: "job-1" });
    }
    expect(d.recordFailure).not.toHaveBeenCalled();
  });

  it.each([
    ["ClientLoginError broken", new ClientLoginError("broken", "GOOGLE_GA", "GREY"), "broken"],
    ["ClientLoginError feature_off", new ClientLoginError("feature_off", "GOOGLE_GA"), "feature_off"],
    ["SourceLoginError not_connected", new SourceLoginError("not_connected", "CALLRAIL"), "not_connected"],
    ["SourceAccessError (a per-property 401/403)", new SourceAccessError("GOOGLE_GA", "403"), "access_denied"],
  ])("%s: recorded as skipped (not failed), no retry", async (_n, err, code) => {
    const d = deps({ fetch: jest.fn(async () => Promise.reject(err)) });
    expect(await run(d)).toEqual({ status: "skipped", reason: `login ${code}` });
    expect(d.load).not.toHaveBeenCalled();
    expect(d.recordFailure).toHaveBeenCalledWith(
      expect.objectContaining({ sourceId: 41, from: "2026-11-30", to: "2026-12-02", status: "skipped", error: expect.stringContaining(code) }),
    );
  });

  it("the Ads quota pause (the real AdsQuotaPausedError) is deferred to its `until`, not retried as transient", async () => {
    const until = new Date("2026-12-03T10:00:00Z");
    const d = deps({ fetch: jest.fn(async () => Promise.reject(new AdsQuotaPausedError(until))) });
    expect(await run(d)).toEqual({ status: "deferred", retryAt: until });
    expect(d.recordFailure).not.toHaveBeenCalled();
  });

  it("a GA4 property quota is deferred the same way", async () => {
    const at = new Date("2026-12-03T10:00:00Z");
    const d = deps({ fetch: jest.fn(async () => Promise.reject(new Ga4QuotaExhaustedError("123", at, "hourly"))) });
    expect(await run(d)).toEqual({ status: "deferred", retryAt: at });
  });

  it("an unexpected response shape fails the window without retrying (a retry gets the same shape)", async () => {
    const d = deps({ fetch: jest.fn(async () => Promise.reject(new UnexpectedShapeError("CallRail", "call without first_call"))) });
    expect(await run(d)).toEqual({ status: "failed", reason: expect.stringContaining("unexpected response shape") });
    expect(d.recordFailure).toHaveBeenCalledWith(expect.objectContaining({ status: "failed" }));
  });

  it("a transient error is rethrown for BullMQ to retry, and recorded only on the final attempt", async () => {
    const boom = () => jest.fn(async () => Promise.reject(new Error("connection reset")));
    const early = deps({ load: boom() });
    await expect(run(early, JOB, false)).rejects.toThrow("connection reset");
    expect(early.recordFailure).not.toHaveBeenCalled();
    const last = deps({ load: boom() });
    await expect(run(last, JOB, true)).rejects.toThrow("connection reset");
    expect(last.recordFailure).toHaveBeenCalledWith(expect.objectContaining({ status: "failed", error: expect.stringContaining("connection reset") }));
  });

  it("HighLevel is skipped unless OUTBOUND_MODE is live, without calling the API", async () => {
    const ghl = { ...SOURCE, kind: "GHL" as const };
    const job = { ...JOB, fetcher: "ghl" as const };
    for (const mode of ["off", "test"] as const) {
      const d = deps({ loadSource: jest.fn(async () => ghl), outboundMode: jest.fn(() => mode) });
      expect(await run(d, job)).toEqual({ status: "skipped", reason: "highlevel only in live" });
      expect(d.fetch).not.toHaveBeenCalled();
    }
    const live = deps({ loadSource: jest.fn(async () => ghl), outboundMode: jest.fn(() => "live") });
    expect((await run(live, job)).status).toBe("loaded");
  });

  it("an unknown or inactive source is skipped", async () => {
    expect(await run(deps({ loadSource: jest.fn(async () => null) }))).toEqual({ status: "skipped", reason: "source gone" });
    expect(await run(deps({ loadSource: jest.fn(async () => ({ ...SOURCE, active: false })) }))).toEqual({
      status: "skipped",
      reason: "source inactive",
    });
  });

  it("a failure that can't be recorded doesn't hide the original error", async () => {
    const d = deps({
      fetch: jest.fn(async () => Promise.reject(new Error("upstream 500"))),
      recordFailure: jest.fn(async () => Promise.reject(new Error("db down"))),
    });
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    await expect(run(d)).rejects.toThrow("upstream 500");
    err.mockRestore();
  });
});

describe("classifyFetchError", () => {
  it("sorts login, access, quota, shape and transient errors", () => {
    expect(classifyFetchError(new ClientLoginError("broken", "GOOGLE_GSC"))).toEqual({ kind: "login", code: "broken" });
    expect(classifyFetchError(new SourceLoginError("feature_off", "GHL"))).toEqual({ kind: "login", code: "feature_off" });
    expect(classifyFetchError(new SourceAccessError("GOOGLE_ADS", "401"))).toEqual({ kind: "login", code: "access_denied" });
    const until = new Date();
    expect(classifyFetchError(new AdsQuotaPausedError(until))).toEqual({ kind: "quota", retryAt: until });
    expect(classifyFetchError(new UnexpectedShapeError("GBP", "x"))).toEqual({ kind: "shape" });
    expect(classifyFetchError(new Error("boom"))).toEqual({ kind: "transient" });
  });
});

describe("enqueueFetchJobs: one job per (source, fetcher), deduped across nights", () => {
  function fakeQueue(existing: Record<string, { state: string; data: FetchJobData }>) {
    const added: { id: string; data: FetchJobData }[] = [];
    const removed: string[] = [];
    const q: FetchQueueLike = {
      getJob: jest.fn(async (id: string) => {
        const e = existing[id];
        if (!e) return undefined;
        return {
          data: e.data,
          getState: async () => e.state,
          remove: async () => {
            removed.push(id);
            delete existing[id];
          },
        };
      }),
      add: jest.fn(async (_name: string, data: FetchJobData, opts: { jobId: string }) => {
        added.push({ id: opts.jobId, data });
      }),
    };
    return { q, added, removed };
  }
  const tonight: FetchJobData = { sourceId: 7, fetcher: "ads", from: "2026-11-04", to: "2026-12-03", runKind: "nightly", planDay: "2026-12-04" };

  it("the job id is stable per source and fetcher (no day or plan date in it)", async () => {
    const { q, added } = fakeQueue({});
    await enqueueFetchJobs([tonight], q);
    expect(added).toEqual([{ id: "af-7-ads", data: tonight }]);
  });

  it("an unfinished job from last night is replaced by one covering both windows", async () => {
    const last: FetchJobData = { ...tonight, from: "2026-09-04", to: "2026-12-02", runKind: "weekly", planDay: "2026-12-03" };
    const { q, added, removed } = fakeQueue({ "af-7-ads": { state: "waiting", data: last } });
    await enqueueFetchJobs([tonight], q);
    expect(removed).toEqual(["af-7-ads"]);
    expect(added).toEqual([{ id: "af-7-ads", data: { ...tonight, from: "2026-09-04", to: "2026-12-03", runKind: "weekly" } }]);
  });

  it("a job a worker picks up between getState() and remove() is treated as active; the rest of the plan still queues", async () => {
    const last: FetchJobData = { ...tonight, from: "2026-11-03", to: "2026-12-02", planDay: "2026-12-03" };
    const other: FetchJobData = { ...tonight, sourceId: 8 };
    const { q, added } = fakeQueue({ "af-7-ads": { state: "waiting", data: last } });
    const getJob = q.getJob as jest.Mock;
    const real = getJob.getMockImplementation()!;
    getJob.mockImplementation(async (id: string) => {
      const j = await real(id);
      return j && { ...j, remove: async () => Promise.reject(new Error("Job af-7-ads could not be removed because it is locked by another worker")) };
    });
    const r = await enqueueFetchJobs([tonight, other], q);
    expect(r).toEqual({ added: 1, merged: 0, skipped: 1 });
    expect(added).toEqual([{ id: "af-8-ads", data: other }]);
  });

  it("a job that is running now is left alone (no duplicate)", async () => {
    const { q, added, removed } = fakeQueue({ "af-7-ads": { state: "active", data: { ...tonight, planDay: "2026-12-03" } } });
    await enqueueFetchJobs([tonight], q);
    expect(removed).toEqual([]);
    expect(added).toEqual([]);
  });
});

describe("paused fetchers", () => {
  it("a CallRail job (paused for now) is skipped without calling the API, even in live", async () => {
    const d = deps({ loadSource: jest.fn(async () => ({ ...SOURCE, kind: "CALLRAIL" as const })), outboundMode: jest.fn(() => "live") });
    expect(await run(d, { ...JOB, fetcher: "callrail" })).toEqual({ status: "skipped", reason: "callrail paused" });
    expect(d.fetch).not.toHaveBeenCalled();
  });
});
