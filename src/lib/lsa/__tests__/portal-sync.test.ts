import { syncLeadStatus, pushLeadStatusToPortal } from "@/lib/lsa/portal-sync";
import prisma from "@/lib/prisma";

// Portal sync runs per agency on that agency's own LSA_PORTAL session (Task B0):
// Magnet connects its session like any agency; no session, no sync.
const customerAgency: Record<string, string> = { "111": "agency_magnet", "222": "agency_b", "333": "agency_c" };
const sessions: Record<string, string> = { agency_magnet: "magnet-bot", agency_b: "bravo-bot" };
// The id's owner comes from ClientDataSourceId (B3).
jest.mock("@/lib/platform/data-source-ids", () => ({
  ownerOfExternalId: async (_service: string, id: string) =>
    customerAgency[id] ? { clientAccountId: `client_${id}`, agencyId: customerAgency[id] } : null,
}));
jest.mock("@/lib/agencies/connections", () => {
  class AgencyConnectionError extends Error {}
  return {
    AgencyConnectionError,
    getConnectionSecrets: async (agencyId: string, service: string) => {
      if (service !== "LSA_PORTAL" || !sessions[agencyId]) throw new AgencyConnectionError("no session");
      return { session: sessions[agencyId] };
    },
  };
});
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

const params = { lsaCustomerId: "111", googleLeadId: "L1", action: "BOOKED" as const, session: "magnet-bot" };

describe("pushLeadStatusToPortal", () => {
  it("returns NOT_CONFIGURED when sidecar env is missing", async () => {
    delete process.env.CLAUDE_SIDECAR_URL;
    const r = await pushLeadStatusToPortal(params);
    expect(r).toEqual({ ok: false, code: "NOT_CONFIGURED", error: expect.any(String) });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("POSTs to the sidecar with bearer auth and returns ok on 200", async () => {
    (global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({ ok: true, session: "magnet-bot" }) });
    const r = await pushLeadStatusToPortal(params);
    expect(r).toEqual({ ok: true });
    const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
    expect(url).toBe("https://sidecar.test/platform/lsa/lead-status");
    expect(init.headers.Authorization).toBe("Bearer tok");
    expect(JSON.parse(init.body)).toEqual(params);
  });

  it("fails closed when the sidecar doesn't echo the session (an older, shared-session sidecar)", async () => {
    (global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    expect(await pushLeadStatusToPortal(params)).toMatchObject({ ok: false, code: "NOT_CONFIGURED" });
  });

  it("fails closed when the sidecar echoes a different session", async () => {
    (global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({ ok: true, session: "someone-else" }) });
    expect(await pushLeadStatusToPortal(params)).toMatchObject({ ok: false, code: "NOT_CONFIGURED" });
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
    // A current sidecar echoes the session it pushed with.
    global.fetch = jest.fn(async (_url: unknown, init?: RequestInit) => ({
      ok: true,
      json: async () => ({ ok: true, session: JSON.parse(String(init?.body)).session }),
    })) as unknown as typeof fetch;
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

  it("Magnet's lead is pushed on Magnet's own portal session", async () => {
    p.lsaLead.findUnique.mockResolvedValue({ id: "l1", lsaCustomerId: "111", googleLeadId: "L1", googleStatusSyncState: "NONE" });
    expect(await syncLeadStatus("111", "l1", "BOOKED")).toEqual({ ok: true });
    const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body);
    expect(body).toEqual({ lsaCustomerId: "111", googleLeadId: "L1", action: "BOOKED", session: "magnet-bot" });
  });

  it("another agency's lead uses that agency's own session, never Magnet's", async () => {
    p.lsaLead.findUnique.mockResolvedValue({ id: "l2", lsaCustomerId: "222", googleLeadId: "L2", googleStatusSyncState: "NONE" });
    expect(await syncLeadStatus("222", "l2", "ARCHIVE")).toEqual({ ok: true });
    expect(JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body).session).toBe("bravo-bot");
  });

  it("an agency without an LSA_PORTAL connection gets no sync (and nothing is written)", async () => {
    p.lsaLead.findUnique.mockResolvedValue({ id: "l3", lsaCustomerId: "333", googleLeadId: "L3", googleStatusSyncState: "NONE" });
    const r = await syncLeadStatus("333", "l3", "BOOKED");
    expect(r).toMatchObject({ ok: false, code: "ACCESS_DENIED" });
    expect(global.fetch).not.toHaveBeenCalled();
    expect(p.lsaLead.update).not.toHaveBeenCalled();
  });

  it("OUTBOUND_MODE=off refuses before the sidecar is called", async () => {
    process.env.OUTBOUND_MODE = "off";
    p.lsaLead.findUnique.mockResolvedValue({ id: "l1", lsaCustomerId: "111", googleLeadId: "L1", googleStatusSyncState: "NONE" });
    const r = await syncLeadStatus("111", "l1", "BOOKED");
    expect(r).toMatchObject({ ok: false, code: "NOT_CONFIGURED" });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("an older sidecar (no session echo) leaves the lead FAILED, never SYNCED", async () => {
    (global.fetch as jest.Mock).mockImplementation(async () => ({ ok: true, json: async () => ({ ok: true }) }));
    p.lsaLead.findUnique.mockResolvedValue({ id: "l1", lsaCustomerId: "111", googleLeadId: "L1", googleStatusSyncState: "NONE" });
    const r = await syncLeadStatus("111", "l1", "BOOKED");
    expect(r).toMatchObject({ ok: false, code: "NOT_CONFIGURED" });
    const last = p.lsaLead.update.mock.calls.at(-1)![0];
    expect(last.data.googleStatusSyncState).toBe("FAILED");
    expect(last.data.status).toBeUndefined();
    expect(global.fetch).toHaveBeenCalledTimes(1);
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
