const startScheduler = jest.fn();
const autoConnect = jest.fn(() => Promise.resolve());
const worker = () => ({ on: jest.fn() });
const startCrmWebhookWorker = jest.fn(worker);
const startProvisioningWorker = jest.fn(worker);
const startEmailReplyWorker = jest.fn(worker);
const startVaultWorker = jest.fn(worker);

jest.mock("@/lib/scheduler", () => ({ startScheduler }));
jest.mock("@/lib/whatsapp/connection", () => ({ autoConnect }));
jest.mock("@/lib/crm/webhooks/worker", () => ({ startCrmWebhookWorker }));
jest.mock("@/lib/provisioning/worker", () => ({ startProvisioningWorker }));
jest.mock("@/lib/email-replies/worker", () => ({ startEmailReplyWorker }));
jest.mock("@/lib/vault/worker", () => ({ startVaultWorker }));
const startAgencyAgentWorker = jest.fn(worker);
jest.mock("@/lib/agency-agents/worker", () => ({ startAgencyAgentWorker }));
const startTranscribeWorker = jest.fn();
jest.mock("@/lib/team-mcp/transcribe-worker", () => ({ startTranscribeWorker }));
const startAnalyticsJobs = jest.fn(async () => {});
jest.mock("@/lib/analytics-store/jobs", () => ({ startAnalyticsJobs }));

import { register } from "@/instrumentation";

const ENV = { ...process.env };
afterEach(() => {
  process.env = { ...ENV };
  jest.clearAllMocks();
});

describe("instrumentation under safe mode", () => {
  it("starts no scheduler, worker or WhatsApp connection when OUTBOUND_MODE is off", async () => {
    process.env = { ...ENV, NEXT_RUNTIME: "nodejs", NODE_ENV: "production", OUTBOUND_MODE: "off", WHATSAPP_PROVIDER: "baileys" };
    await register();
    expect(startScheduler).not.toHaveBeenCalled();
    expect(autoConnect).not.toHaveBeenCalled();
    expect(startCrmWebhookWorker).not.toHaveBeenCalled();
    expect(startProvisioningWorker).not.toHaveBeenCalled();
    expect(startEmailReplyWorker).not.toHaveBeenCalled();
    expect(startVaultWorker).not.toHaveBeenCalled();
    expect(startAnalyticsJobs).not.toHaveBeenCalled();
    expect(startAgencyAgentWorker).not.toHaveBeenCalled();
    expect(startTranscribeWorker).not.toHaveBeenCalled();
  });

  it("AGENTS=on outside live starts the agent worker and the transcribe worker, nothing else", async () => {
    process.env = { ...ENV, NEXT_RUNTIME: "nodejs", NODE_ENV: "production", OUTBOUND_MODE: "off", AGENTS: "on", REDIS_URL: "redis://r:6379" };
    const log = jest.spyOn(console, "log").mockImplementation(() => {});
    await register();
    log.mockRestore();
    expect(startAgencyAgentWorker).toHaveBeenCalledTimes(1);
    expect(startTranscribeWorker).toHaveBeenCalledTimes(1);
    expect(startScheduler).not.toHaveBeenCalled();
    expect(startCrmWebhookWorker).not.toHaveBeenCalled();
    expect(startVaultWorker).not.toHaveBeenCalled();
  });

  it("AGENTS=on without REDIS_URL in production starts neither worker", async () => {
    const env = { ...ENV, NEXT_RUNTIME: "nodejs", NODE_ENV: "production", OUTBOUND_MODE: "off", AGENTS: "on" } as Record<string, string | undefined>;
    delete env.REDIS_URL;
    process.env = env as NodeJS.ProcessEnv;
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    const log = jest.spyOn(console, "log").mockImplementation(() => {});
    await register();
    err.mockRestore();
    log.mockRestore();
    expect(startAgencyAgentWorker).not.toHaveBeenCalled();
    expect(startTranscribeWorker).not.toHaveBeenCalled();
  });

  it("starts the scheduler and workers in production when OUTBOUND_MODE is live", async () => {
    process.env = { ...ENV, NEXT_RUNTIME: "nodejs", NODE_ENV: "production", OUTBOUND_MODE: "live", WHATSAPP_PROVIDER: "whapi", REDIS_URL: "redis://r:6379" };
    await register();
    expect(startScheduler).toHaveBeenCalledTimes(1);
    expect(startCrmWebhookWorker).toHaveBeenCalledTimes(1);
    expect(startVaultWorker).toHaveBeenCalledTimes(1);
    expect(startAgencyAgentWorker).toHaveBeenCalledTimes(1);
    expect(startTranscribeWorker).toHaveBeenCalledTimes(1);
  });

  it("starts no BullMQ workers in production without REDIS_URL (no silent inline fallback)", async () => {
    const env = { ...ENV, NEXT_RUNTIME: "nodejs", NODE_ENV: "production", OUTBOUND_MODE: "live", WHATSAPP_PROVIDER: "whapi" } as Record<string, string | undefined>;
    delete env.REDIS_URL;
    process.env = env as NodeJS.ProcessEnv;
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    await register();
    expect(err).toHaveBeenCalled();
    err.mockRestore();
    expect(startScheduler).toHaveBeenCalledTimes(1);
    expect(startCrmWebhookWorker).not.toHaveBeenCalled();
    expect(startVaultWorker).not.toHaveBeenCalled();
    expect(startTranscribeWorker).not.toHaveBeenCalled();
  });
});
