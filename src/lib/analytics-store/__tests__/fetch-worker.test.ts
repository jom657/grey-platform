// Task C5: the analytics-fetch worker's job body. fetchDay and loadWindow are
// mocked: no API is called and no database is touched.
import { ClientLoginError } from "@/lib/platform/client-login";
import { FetchQuotaError, SourceLoginError, type FetchDayResult, type SourceRow } from "../fetch/types";
import { Ga4QuotaExhaustedError } from "../fetch/rate-limit";
import { classifyFetchError, runFetchJob, type FetchJobDeps } from "../fetch-worker";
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

const JOB: FetchJobData = { sourceId: 41, fetcher: "ga4", day: "2026-12-02", runKind: "nightly", planDay: "2026-12-03" };

const RESULT: FetchDayResult = {
  table: "ga_channel_day",
  rows: [{ day: "2026-12-02", channel_name: "Organic Search", sessions: 3 }],
  totals: [{ day: "2026-12-02", sessions: 3 }],
  flags: { sampled: false },
  also: [{ table: "ga_event_day", rows: [], totals: [{ day: "2026-12-02", sessions: 3 }] }],
};

function deps(over: Partial<FetchJobDeps> = {}): FetchJobDeps & { [k: string]: jest.Mock } {
  return {
    loadSource: jest.fn(async () => SOURCE),
    fetch: jest.fn(async () => RESULT),
    load: jest.fn(async () => ({ rows: 1, runId: 1 })),
    recordFailure: jest.fn(async () => {}),
    outboundMode: () => "off",
    ...over,
  } as FetchJobDeps & { [k: string]: jest.Mock };
}

describe("runFetchJob", () => {
  it("fetches the day and loads every table with the run kind and job id", async () => {
    const d = deps();
    const out = await runFetchJob(JOB, "job-1", d);
    expect(out).toEqual({ status: "loaded", rows: 2 });
    expect(d.fetch).toHaveBeenCalledWith(SOURCE, "2026-12-02", "ga4");
    expect(d.load).toHaveBeenCalledTimes(2);
    expect((d.load as jest.Mock).mock.calls.map((c) => c[0].table)).toEqual(["ga_channel_day", "ga_event_day"]);
    for (const [input] of (d.load as jest.Mock).mock.calls) {
      expect(input).toMatchObject({ sourceId: 41, from: "2026-12-02", to: "2026-12-02", runKind: "nightly", jobId: "job-1" });
    }
    expect(d.recordFailure).not.toHaveBeenCalled();
  });

  it.each([
    ["ClientLoginError broken", new ClientLoginError("broken", "GOOGLE_GA", "GREY"), "broken"],
    ["ClientLoginError feature_off", new ClientLoginError("feature_off", "GOOGLE_GA"), "feature_off"],
    ["SourceLoginError not_connected", new SourceLoginError("not_connected", "CALLRAIL"), "not_connected"],
  ])("%s: records a failed run and skips without retrying", async (_n, err, code) => {
    const d = deps({ fetch: jest.fn(async () => Promise.reject(err)) });
    const out = await runFetchJob(JOB, "job-2", d);
    expect(out).toEqual({ status: "skipped", reason: `login ${code}` });
    expect(d.load).not.toHaveBeenCalled();
    expect(d.recordFailure).toHaveBeenCalledWith(
      expect.objectContaining({ sourceId: 41, day: "2026-12-02", runKind: "nightly", jobId: "job-2", error: expect.stringContaining(code) }),
    );
  });

  it("a transient error records the failure and rethrows (BullMQ retries with backoff)", async () => {
    const d = deps({ load: jest.fn(async () => Promise.reject(new Error("connection reset"))) });
    await expect(runFetchJob(JOB, "job-3", d)).rejects.toThrow("connection reset");
    expect(d.recordFailure).toHaveBeenCalledWith(expect.objectContaining({ error: expect.stringContaining("connection reset") }));
  });

  it("a spent quota is deferred to the source's retry time, not counted as an attempt", async () => {
    const at = new Date("2026-12-03T10:00:00Z");
    for (const err of [new FetchQuotaError("ads", at, "429"), new Ga4QuotaExhaustedError("123", at, "hourly")]) {
      const d = deps({ fetch: jest.fn(async () => Promise.reject(err)) });
      expect(await runFetchJob(JOB, "job-4", d)).toEqual({ status: "deferred", retryAt: at });
      expect(d.recordFailure).toHaveBeenCalledWith(expect.objectContaining({ error: expect.stringContaining("quota") }));
    }
  });

  it("HighLevel is skipped unless OUTBOUND_MODE is live, without calling the API", async () => {
    const ghl = { ...SOURCE, kind: "GHL" as const };
    const job = { ...JOB, fetcher: "ghl" as const };
    for (const mode of ["off", "test"] as const) {
      const d = deps({ loadSource: jest.fn(async () => ghl), outboundMode: () => mode });
      expect(await runFetchJob(job, "job-5", d)).toEqual({ status: "skipped", reason: "highlevel only in live" });
      expect(d.fetch).not.toHaveBeenCalled();
    }
    const live = deps({ loadSource: jest.fn(async () => ghl), outboundMode: () => "live" });
    expect((await runFetchJob(job, "job-5", live)).status).toBe("loaded");
  });

  it("an unknown or inactive source is skipped", async () => {
    expect(await runFetchJob(JOB, "j", deps({ loadSource: jest.fn(async () => null) }))).toEqual({ status: "skipped", reason: "source gone" });
    expect(await runFetchJob(JOB, "j", deps({ loadSource: jest.fn(async () => ({ ...SOURCE, active: false })) }))).toEqual({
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
    await expect(runFetchJob(JOB, "j", d)).rejects.toThrow("upstream 500");
    err.mockRestore();
  });
});

describe("classifyFetchError", () => {
  it("sorts login, quota and transient errors", () => {
    expect(classifyFetchError(new ClientLoginError("broken", "GOOGLE_GSC"))).toEqual({ kind: "login", code: "broken" });
    expect(classifyFetchError(new SourceLoginError("feature_off", "GHL"))).toEqual({ kind: "login", code: "feature_off" });
    const at = new Date();
    expect(classifyFetchError(new FetchQuotaError("ads", at, "x"))).toEqual({ kind: "quota", retryAt: at });
    expect(classifyFetchError(new Error("boom"))).toEqual({ kind: "transient" });
  });
});
