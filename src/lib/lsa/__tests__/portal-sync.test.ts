import { syncLeadStatus, pushLeadStatusToPortal } from "@/lib/lsa/portal-sync";
import prisma from "@/lib/prisma";

jest.mock("@/lib/agencies/google", () => ({ agencyForLsaCustomer: async () => null }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    lsaLead: { findUnique: jest.fn(), update: jest.fn() },
    lsaAutomationConfig: { findUnique: jest.fn() },
  },
}));

const p = prisma as unknown as {
  lsaLead: { findUnique: jest.Mock; update: jest.Mock };
  lsaAutomationConfig: { findUnique: jest.Mock };
};

const OLD_ENV = process.env;
beforeEach(() => {
  jest.resetAllMocks();
  process.env = { ...OLD_ENV, CLAUDE_SIDECAR_URL: "https://sidecar.test", CLAUDE_SIDECAR_TOKEN: "tok" };
  global.fetch = jest.fn();
});
afterAll(() => {
  process.env = OLD_ENV;
});

const params = { lsaCustomerId: "111", googleLeadId: "L1", action: "BOOKED" as const };

describe("pushLeadStatusToPortal", () => {
  it("returns NOT_CONFIGURED when sidecar env is missing", async () => {
    delete process.env.CLAUDE_SIDECAR_URL;
    const r = await pushLeadStatusToPortal(params);
    expect(r).toEqual({ ok: false, code: "NOT_CONFIGURED", error: expect.any(String) });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("POSTs to the sidecar with bearer auth and returns ok on 200", async () => {
    (global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    const r = await pushLeadStatusToPortal(params);
    expect(r).toEqual({ ok: true });
    const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
    expect(url).toBe("https://sidecar.test/lsa/lead-status");
    expect(init.headers.Authorization).toBe("Bearer tok");
    expect(JSON.parse(init.body)).toEqual(params);
  });

  it("maps a typed error body to the same code", async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: false,
      json: async () => ({ ok: false, code: "ACCESS_DENIED", error: "bot not granted" }),
    });
    const r = await pushLeadStatusToPortal(params);
    expect(r).toEqual({ ok: false, code: "ACCESS_DENIED", error: "bot not granted" });
  });

  it("returns UNKNOWN when the response is not JSON / has no code", async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: false,
      json: async () => {
        throw new Error("no json");
      },
    });
    const r = await pushLeadStatusToPortal(params);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("UNKNOWN");
  });

  it("returns UNKNOWN when fetch throws", async () => {
    (global.fetch as jest.Mock).mockRejectedValue(new Error("network"));
    const r = await pushLeadStatusToPortal(params);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("UNKNOWN");
  });
});

describe("syncLeadStatus", () => {
  beforeEach(() => {
    process.env = { ...OLD_ENV, CLAUDE_SIDECAR_URL: "https://sidecar.test", CLAUDE_SIDECAR_TOKEN: "tok" };
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    p.lsaLead.update.mockResolvedValue({});
    p.lsaAutomationConfig.findUnique.mockResolvedValue({ portalSyncEnabled: true });
  });

  it("rejects a lead that isn't the customer's", async () => {
    p.lsaLead.findUnique.mockResolvedValue({ id: "l1", lsaCustomerId: "999", googleLeadId: "L1" });
    const r = await syncLeadStatus("111", "l1", "BOOKED");
    expect(r).toEqual({ ok: false, code: "LEAD_NOT_FOUND", error: expect.any(String) });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("blocks when portal sync is disabled for the client", async () => {
    p.lsaLead.findUnique.mockResolvedValue({ id: "l1", lsaCustomerId: "111", googleLeadId: "L1" });
    p.lsaAutomationConfig.findUnique.mockResolvedValue({ portalSyncEnabled: false });
    const r = await syncLeadStatus("111", "l1", "BOOKED");
    expect(r).toEqual({ ok: false, code: "ACCESS_DENIED", error: expect.any(String) });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("is idempotent — already SYNCED for the same action returns ok without pushing", async () => {
    p.lsaLead.findUnique.mockResolvedValue({
      id: "l1",
      lsaCustomerId: "111",
      googleLeadId: "L1",
      googleStatusSyncState: "SYNCED",
      googleStatusSyncAction: "BOOKED",
    });
    const r = await syncLeadStatus("111", "l1", "BOOKED");
    expect(r).toEqual({ ok: true });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("on success sets internal status + SYNCED", async () => {
    p.lsaLead.findUnique.mockResolvedValue({
      id: "l1",
      lsaCustomerId: "111",
      googleLeadId: "L1",
      googleStatusSyncState: "NONE",
    });
    const r = await syncLeadStatus("111", "l1", "BOOKED");
    expect(r).toEqual({ ok: true });
    const last = p.lsaLead.update.mock.calls.at(-1)![0];
    expect(last.data.googleStatusSyncState).toBe("SYNCED");
    expect(last.data.status).toBe("BOOKED");
    expect(last.data.googleStatusSyncedAt).toBeInstanceOf(Date);
  });

  it("on portal failure sets FAILED + error", async () => {
    p.lsaLead.findUnique.mockResolvedValue({
      id: "l1",
      lsaCustomerId: "111",
      googleLeadId: "L1",
      googleStatusSyncState: "NONE",
    });
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: false,
      json: async () => ({ ok: false, code: "SESSION_EXPIRED", error: "expired" }),
    });
    const r = await syncLeadStatus("111", "l1", "ARCHIVE");
    expect(r).toEqual({ ok: false, code: "SESSION_EXPIRED", error: "expired" });
    const last = p.lsaLead.update.mock.calls.at(-1)![0];
    expect(last.data.googleStatusSyncState).toBe("FAILED");
    expect(last.data.googleStatusSyncError).toBe("expired");
  });
});
