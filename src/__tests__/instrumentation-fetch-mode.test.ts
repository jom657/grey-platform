// Task C5: the pre-launch fetch mode. With OUTBOUND_MODE=off and
// ANALYTICS_FETCH=on only the analytics-fetch worker and its planner start: no
// scheduler, no sender worker, no other queue. A send attempted in that mode is
// refused at the send layer and leaves nothing queued behind.
const queues: string[] = [];
const workers: string[] = [];
const queueAdds: string[] = [];
jest.mock("bullmq", () => ({
  Queue: jest.fn().mockImplementation((name: string) => {
    queues.push(name);
    return { add: jest.fn(async () => queueAdds.push(name)), addBulk: jest.fn(async () => queueAdds.push(name)), on: jest.fn() };
  }),
  Worker: jest.fn().mockImplementation((name: string) => {
    workers.push(name);
    return { on: jest.fn(), close: jest.fn() };
  }),
  DelayedError: class DelayedError extends Error {},
}));
const crons: string[] = [];
jest.mock("node-cron", () => ({
  __esModule: true,
  default: { schedule: jest.fn((expr: string) => (crons.push(expr), { stop: jest.fn() })) },
}));
const startScheduler = jest.fn();
const worker = () => ({ on: jest.fn() });
const startCrmWebhookWorker = jest.fn(worker);
const startProvisioningWorker = jest.fn(worker);
const startEmailReplyWorker = jest.fn(worker);
const startVaultWorker = jest.fn(worker);
jest.mock("@/lib/scheduler", () => ({ startScheduler }));
jest.mock("@/lib/crm/webhooks/worker", () => ({ startCrmWebhookWorker }));
jest.mock("@/lib/provisioning/worker", () => ({ startProvisioningWorker }));
jest.mock("@/lib/email-replies/worker", () => ({ startEmailReplyWorker }));
jest.mock("@/lib/vault/worker", () => ({ startVaultWorker }));
// The transcribe worker's own start (claim release, temp dirs) is covered in transcribe-worker.test.ts.
const startTranscribeWorker = jest.fn();
jest.mock("@/lib/team-mcp/transcribe-worker", () => ({ startTranscribeWorker }));
const gmailSend = jest.fn();
jest.mock("googleapis", () => ({ google: { gmail: jest.fn(() => ({ users: { messages: { send: gmailSend } } })) } }));

import { register } from "@/instrumentation";

const ENV = { ...process.env };
function setEnv(over: Record<string, string | undefined>) {
  const env: Record<string, string | undefined> = {
    ...ENV,
    NEXT_RUNTIME: "nodejs",
    NODE_ENV: "production",
    REDIS_URL: "redis://r:6379",
    // Importing the worker loads the Prisma client, whose startup guard wants a platform_* URL (never connected here).
    DATABASE_URL: "postgresql://u:p@127.0.0.1:1/platform_test",
    ...over,
  };
  for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
  process.env = env as NodeJS.ProcessEnv;
}

beforeEach(async () => {
  queues.length = 0;
  workers.length = 0;
  queueAdds.length = 0;
  crons.length = 0;
  jest.clearAllMocks();
  const jobs = await import("@/lib/analytics-store/jobs");
  jobs.__resetAnalyticsJobsForTests();
});
afterAll(() => {
  process.env = { ...ENV };
});

describe("backfill-only mode (OUTBOUND_MODE=off + ANALYTICS_FETCH=backfill)", () => {
  it("starts only the backfill tick: no fetch worker, no nightly plan, no freshness check, nothing else", async () => {
    setEnv({ OUTBOUND_MODE: "off", ANALYTICS_FETCH: "backfill" });
    const log = jest.spyOn(console, "log").mockImplementation(() => {});
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    await register();
    log.mockRestore();
    err.mockRestore();
    expect(workers).toEqual([]);
    expect(crons).toEqual(["*/10 * * * *"]);
    expect(startScheduler).not.toHaveBeenCalled();
    expect(queueAdds).toEqual([]);
  });
});

describe("pre-launch fetch mode (OUTBOUND_MODE=off + ANALYTICS_FETCH=on)", () => {
  it("starts only the analytics-fetch worker and its planner", async () => {
    setEnv({ OUTBOUND_MODE: "off", ANALYTICS_FETCH: "on" });
    const log = jest.spyOn(console, "log").mockImplementation(() => {});
    await register();
    log.mockRestore();
    expect(workers).toEqual(["analytics-fetch"]);
    // Importing the shared Redis connection (agents/queue) constructs that
    // module's Queue objects, but no other worker runs and nothing is queued.
    expect(queues).not.toContain("crm-webhook");
    expect(queueAdds).toEqual([]);
    // Planner: nightly plan, freshness check, backfill tick. No retention/vacuum/analyze/monitor.
    expect(crons.sort()).toEqual(["*/10 * * * *", "15 8 * * *", "30 13 * * *"].sort());
    expect(startScheduler).not.toHaveBeenCalled();
    expect(startCrmWebhookWorker).not.toHaveBeenCalled();
    expect(startProvisioningWorker).not.toHaveBeenCalled();
    expect(startEmailReplyWorker).not.toHaveBeenCalled();
    expect(startVaultWorker).not.toHaveBeenCalled();
    expect(startTranscribeWorker).not.toHaveBeenCalled();
  });

  it("a send refused in off leaves no queued email or job behind", async () => {
    setEnv({ OUTBOUND_MODE: "off", ANALYTICS_FETCH: "on" });
    const log = jest.spyOn(console, "log").mockImplementation(() => {});
    await register();
    log.mockRestore();
    const { sendEmailViaGmail } = await import("@/lib/gmail");
    const { OutboundBlockedError } = await import("@/lib/platform/outbound");
    await expect(
      sendEmailViaGmail({ to: "client@example.com", subject: "x", react: null as never, sender: { auth: {} } as never }),
    ).rejects.toBeInstanceOf(OutboundBlockedError);
    expect(gmailSend).not.toHaveBeenCalled();
    expect(queueAdds).toEqual([]);
  });

  it("without ANALYTICS_FETCH, off starts nothing at all", async () => {
    setEnv({ OUTBOUND_MODE: "off", ANALYTICS_FETCH: undefined });
    const log = jest.spyOn(console, "log").mockImplementation(() => {});
    await register();
    log.mockRestore();
    expect(workers).toEqual([]);
    expect(crons).toEqual([]);
  });

  it("starts nothing in production without Redis (no inline fallback)", async () => {
    setEnv({ OUTBOUND_MODE: "off", ANALYTICS_FETCH: "on", REDIS_URL: undefined });
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    await register();
    expect(err).toHaveBeenCalled();
    err.mockRestore();
    expect(workers).toEqual([]);
    expect(crons).toEqual([]);
  });

  it("live starts the full analytics schedule alongside the rest", async () => {
    setEnv({ OUTBOUND_MODE: "live", ANALYTICS_FETCH: undefined, WHATSAPP_PROVIDER: "whapi" });
    const log = jest.spyOn(console, "log").mockImplementation(() => {});
    await register();
    log.mockRestore();
    expect(startScheduler).toHaveBeenCalledTimes(1);
    expect(workers).toContain("analytics-fetch");
    expect(startTranscribeWorker).toHaveBeenCalledTimes(1);
    // nightly, freshness, backfill, partition monitor, retention, month close, weekly analyze
    expect(crons.length).toBe(7);
  });
});

describe("the website worker", () => {
  // The analytics jobs are covered above; here they would only try a database that isn't there.
  let analytics: jest.SpyInstance;
  beforeEach(async () => {
    analytics = jest.spyOn(await import("@/lib/analytics-store/jobs"), "startAnalyticsJobs").mockResolvedValue(undefined);
  });
  afterEach(() => analytics.mockRestore());

  const started = async (over: Record<string, string | undefined>) => {
    setEnv({ OUTBOUND_MODE: "off", ANALYTICS_FETCH: undefined, WHATSAPP_PROVIDER: "whapi", ...over });
    const log = jest.spyOn(console, "log").mockImplementation(() => {});
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    await register();
    log.mockRestore();
    err.mockRestore();
    return workers.filter((w) => w === "agency-agent" || w === "website-builder");
  };
  const on = { PLATFORM_ENABLED_MODULES: "websites" };

  it.each([
    ["AGENTS=on outside live", { AGENTS: "on" }],
    ["AGENTS=on with the analytics fetch", { AGENTS: "on", ANALYTICS_FETCH: "on" }],
    ["AGENTS=on with the analytics backfill", { AGENTS: "on", ANALYTICS_FETCH: "backfill" }],
    ["live", { OUTBOUND_MODE: "live" }],
  ])("%s: starts next to the agent worker, only while the module is on", async (_case, env) => {
    expect(await started({ ...env, ...on })).toEqual(["agency-agent", "website-builder"]);
    workers.length = 0;
    expect(await started({ ...env, PLATFORM_ENABLED_MODULES: undefined })).toEqual(["agency-agent"]);
  });

  it.each([
    ["off without AGENTS", {}],
    ["no Redis in production", { AGENTS: "on", REDIS_URL: undefined }],
    ["live without Redis in production", { OUTBOUND_MODE: "live", REDIS_URL: undefined }],
  ])("%s: starts neither", async (_case, env) => {
    expect(await started({ ...env, ...on })).toEqual([]);
  });
});
