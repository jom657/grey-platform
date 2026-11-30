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
  });

  it("starts the scheduler and workers in production when OUTBOUND_MODE is live", async () => {
    process.env = { ...ENV, NEXT_RUNTIME: "nodejs", NODE_ENV: "production", OUTBOUND_MODE: "live", WHATSAPP_PROVIDER: "whapi" };
    await register();
    expect(startScheduler).toHaveBeenCalledTimes(1);
    expect(startCrmWebhookWorker).toHaveBeenCalledTimes(1);
    expect(startVaultWorker).toHaveBeenCalledTimes(1);
  });
});
