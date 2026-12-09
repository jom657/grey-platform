/**
 * @jest-environment node
 */
// Grey Ads linking (parity spec §6.1 "Grey Ads"): the team links a client's Ads
// account to the grey manager with a CustomerClientLink invitation. Sending is an
// outbound write (OUTBOUND_MODE guard); reading the status is not. Google's HTTP
// layer is mocked: no real Ads call.
jest.mock("@/lib/prisma", () => {
  const db: Record<string, unknown> = {
    clientAccount: { findUnique: jest.fn() },
    clientDataSourceId: { findMany: jest.fn(async () => []), updateMany: jest.fn(async () => ({ count: 0 })) },
    clientDataSource: { updateMany: jest.fn(async () => ({ count: 1 })) },
  };
  db.$transaction = jest.fn(async (fn: (tx: unknown) => unknown) => fn(db));
  return { __esModule: true, default: db };
});
jest.mock("@/lib/platform/client-login", () => {
  class ClientLoginError extends Error {
    constructor(public code: string) {
      super(code);
    }
  }
  return {
    ClientLoginError,
    accessTokenOf: (l: { token: string }) => l.token,
    resolveGreyAdsLogin: jest.fn(),
    checkClientLogins: jest.fn(),
    resolveLogin: jest.fn(),
    resolvedLoginFrom: jest.fn(),
  };
});
jest.mock("@/lib/platform/data-source-ids", () => {
  const actual = jest.requireActual("@/lib/platform/data-source-ids");
  return {
    ...actual,
    anyOwnerOfExternalId: jest.fn(async () => null),
    addClientDataSourceId: jest.fn(async () => "1234567890"),
    setAdsLinkStatus: jest.fn(async () => {}),
  };
});

import prisma from "@/lib/prisma";
import {
  ClientLoginError,
  checkClientLogins,
  resolveGreyAdsLogin,
  resolveLogin,
  resolvedLoginFrom,
} from "@/lib/platform/client-login";
import {
  DataSourceIdTakenError,
  addClientDataSourceId,
  anyOwnerOfExternalId,
  setAdsLinkStatus,
} from "@/lib/platform/data-source-ids";
import { OutboundBlockedError } from "@/lib/platform/outbound";
import {
  AdsLinkError,
  agencyManagerLogin,
  getAdsLinkStatus,
  readAdsLinkStatusFrom,
  refreshPendingAdsLinks,
  sendAdsLinkRequest,
  sendAdsLinkRequestFrom,
} from "../ads-link";

const findClient = prisma.clientAccount.findUnique as jest.Mock;
const grey = resolveGreyAdsLogin as jest.Mock;
// assertIdFree asks for the id's owner whether its row is active or not.
const anyOwner = anyOwnerOfExternalId as jest.Mock;
const owner = {
  mockResolvedValue: (o: { clientAccountId: string; agencyId?: string } | null) =>
    anyOwner.mockResolvedValue(o ? o.clientAccountId : null),
};
const addId = addClientDataSourceId as jest.Mock;
const setStatus = setAdsLinkStatus as jest.Mock;
const logins = checkClientLogins as jest.Mock;
const idRows = (prisma as unknown as { clientDataSourceId: { findMany: jest.Mock } }).clientDataSourceId.findMany;
const fetchMock = jest.fn();
const ENV = { ...process.env };

const MAGNET_CLIENT = { agencyId: "agency_magnet", agency: { kind: "HOUSE", features: ["tool:lsa"] } };
const GREY_CLIENT = { agencyId: "agency_b", agency: { kind: "WHITE_LABEL", features: ["tool:lsa"] } };

function ok(json: unknown) {
  return { ok: true, status: 200, json: async () => json, text: async () => JSON.stringify(json), headers: new Headers() };
}

beforeEach(() => {
  jest.clearAllMocks();
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
  process.env.OUTBOUND_MODE = "live";
  delete process.env.OUTBOUND_TEST_ALLOWLIST;
  findClient.mockResolvedValue(GREY_CLIENT);
  owner.mockResolvedValue(null);
  grey.mockResolvedValue({
    kind: "GREY",
    token: "grey-token",
    developerToken: "plat-dev",
    managerCustomerId: "5550001111",
    credentialKey: "GREY:p1",
  });
  fetchMock.mockResolvedValue(ok({ result: { resourceName: "customers/5550001111/customerClientLinks/1234567890~42" } }));
});
afterAll(() => {
  process.env = ENV;
});

describe("sendAdsLinkRequest", () => {
  it("invites the client's account from the grey manager with the platform developer token", async () => {
    const res = await sendAdsLinkRequest("c_b", "123-456-7890");
    expect(res).toEqual({ status: "PENDING", resourceName: "customers/5550001111/customerClientLinks/1234567890~42" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/customers\/5550001111\/customerClientLinks:mutate$/);
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({
      Authorization: "Bearer grey-token",
      "developer-token": "plat-dev",
      "login-customer-id": "5550001111",
    });
    expect(JSON.parse(init.body)).toEqual({
      operation: { create: { clientCustomer: "customers/1234567890", status: "PENDING" } },
    });
    // The id is recorded on this client (ClientDataSourceId) only after Google
    // accepted the request, with its link status PENDING.
    expect(addId).toHaveBeenCalledWith(expect.anything(), "c_b", "GOOGLE_ADS", "1234567890");
    expect(setStatus).toHaveBeenCalledWith(expect.anything(), "c_b", "1234567890", "PENDING");
    expect(addId.mock.invocationCallOrder[0]).toBeGreaterThan(fetchMock.mock.invocationCallOrder[0]);
  });

  it.each([
    [400, '{"error":{"message":"CUSTOMER_NOT_FOUND"}}'],
    [403, '{"error":{"message":"denied"}}'],
    [500, "boom"],
  ])("a failed mutate (%s) records nothing: a mistyped id never lands on the client", async (status, body) => {
    fetchMock.mockResolvedValue({ ok: false, status, headers: new Headers(), text: async () => body });
    await expect(sendAdsLinkRequest("c_b", "1234567890")).rejects.toBeInstanceOf(AdsLinkError);
    expect(addId).not.toHaveBeenCalled();
    expect(setStatus).not.toHaveBeenCalled();
  });

  it("a network failure on mutate records nothing", async () => {
    fetchMock.mockRejectedValue(new Error("ECONNRESET"));
    await expect(sendAdsLinkRequest("c_b", "1234567890")).rejects.toThrow("ECONNRESET");
    expect(addId).not.toHaveBeenCalled();
  });

  it("works for Magnet's clients like any agency's", async () => {
    findClient.mockResolvedValue(MAGNET_CLIENT);
    await sendAdsLinkRequest("c_magnet", "1234567890");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("OUTBOUND_MODE=off refuses before any login, write or Google call", async () => {
    process.env.OUTBOUND_MODE = "off";
    await expect(sendAdsLinkRequest("c_b", "1234567890")).rejects.toBeInstanceOf(OutboundBlockedError);
    expect(grey).not.toHaveBeenCalled();
    expect(addId).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("test mode sends only to an allowlisted customer id", async () => {
    process.env.OUTBOUND_MODE = "test";
    process.env.OUTBOUND_TEST_ALLOWLIST = "9999999999";
    await expect(sendAdsLinkRequest("c_b", "1234567890")).rejects.toBeInstanceOf(OutboundBlockedError);
    expect(fetchMock).not.toHaveBeenCalled();
    process.env.OUTBOUND_TEST_ALLOWLIST = "1234567890";
    await sendAdsLinkRequest("c_b", "123-456-7890");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refuses an id that already belongs to another client (agency B can't take agency A's account)", async () => {
    owner.mockResolvedValue({ clientAccountId: "c_a", agencyId: "agency_a" });
    await expect(sendAdsLinkRequest("c_b", "1234567890")).rejects.toBeInstanceOf(DataSourceIdTakenError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("an INACTIVE row on another client also refuses, before any login or Google call (no orphaned invite)", async () => {
    anyOwner.mockResolvedValue("c_a");
    await expect(sendAdsLinkRequest("c_b", "1234567890")).rejects.toBeInstanceOf(DataSourceIdTakenError);
    expect(anyOwner).toHaveBeenCalledWith("GOOGLE_ADS", "1234567890");
    expect(grey).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(addId).not.toHaveBeenCalled();
  });

  it("this client's own (inactive) row is fine: the invite goes out", async () => {
    anyOwner.mockResolvedValue("c_b");
    await sendAdsLinkRequest("c_b", "1234567890");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refuses when the agency doesn't have tool:lsa", async () => {
    findClient.mockResolvedValue({ agencyId: "agency_b", agency: { kind: "WHITE_LABEL", features: [] } });
    await expect(sendAdsLinkRequest("c_b", "1234567890")).rejects.toMatchObject({ code: "feature_off" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a malformed customer id", async () => {
    await expect(sendAdsLinkRequest("c_b", "12345")).rejects.toBeInstanceOf(AdsLinkError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("no grey Ads manager: the resolver's error surfaces and nothing is sent", async () => {
    grey.mockRejectedValue(new ClientLoginError("not_connected", "GOOGLE_ADS"));
    await expect(sendAdsLinkRequest("c_b", "1234567890")).rejects.toBeInstanceOf(ClientLoginError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("an invitation Google already has returns the current status", async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        headers: new Headers(),
        text: async () =>
          JSON.stringify({
            error: { details: [{ errors: [{ errorCode: { managerLinkError: "ALREADY_INVITED_BY_THIS_MANAGER" }, message: "x" }] }] },
          }),
      })
      .mockResolvedValueOnce(ok({ results: [{ customerClientLink: { clientCustomer: "customers/1234567890", status: "PENDING" } }] }));
    expect(await sendAdsLinkRequest("c_b", "1234567890")).toEqual({ status: "PENDING", resourceName: null });
    // Google already has it: recorded, with the status Google reports.
    expect(addId).toHaveBeenCalledWith(expect.anything(), "c_b", "GOOGLE_ADS", "1234567890");
    expect(setStatus).toHaveBeenCalledWith(expect.anything(), "c_b", "1234567890", "PENDING");
  });

  it("another Google error throws Google's reason", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 403, headers: new Headers(), text: async () => '{"error":{"message":"denied"}}' });
    await expect(sendAdsLinkRequest("c_b", "1234567890")).rejects.toThrow("denied");
  });
});

describe("getAdsLinkStatus", () => {
  beforeEach(() => owner.mockResolvedValue({ clientAccountId: "c_b", agencyId: "agency_b" }));

  it("reads the link from the grey manager (no outbound guard: a read)", async () => {
    process.env.OUTBOUND_MODE = "off";
    fetchMock.mockResolvedValue(ok({ results: [{ customerClientLink: { clientCustomer: "customers/1234567890", status: "ACTIVE" } }] }));
    expect(await getAdsLinkStatus("c_b", "123-456-7890")).toBe("ACTIVE");
    // Stored on the client's id, so readiness sees it.
    expect(setStatus).toHaveBeenCalledWith(expect.anything(), "c_b", "1234567890", "ACTIVE");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/customers\/5550001111\/googleAds:search$/);
    expect(JSON.parse(init.body).query).toContain("customer_client_link.client_customer = 'customers/1234567890'");
  });

  it("prefers an active link over older refused ones", async () => {
    fetchMock.mockResolvedValue(
      ok({ results: [{ customerClientLink: { status: "REFUSED" } }, { customerClientLink: { status: "ACTIVE" } }] }),
    );
    expect(await getAdsLinkStatus("c_b", "1234567890")).toBe("ACTIVE");
  });

  it("NONE when the manager has no link for it", async () => {
    fetchMock.mockResolvedValue(ok({ results: [] }));
    expect(await getAdsLinkStatus("c_b", "1234567890")).toBe("NONE");
  });

  it("agency B can't read the status of agency A's customer id", async () => {
    owner.mockResolvedValue({ clientAccountId: "c_a", agencyId: "agency_a" });
    await expect(getAdsLinkStatus("c_b", "1234567890")).rejects.toBeInstanceOf(DataSourceIdTakenError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("agency manager mode (client access page)", () => {
  const walkLogin = resolveLogin as jest.Mock;
  const resolvedFrom = resolvedLoginFrom as jest.Mock;
  const db = prisma as unknown as {
    clientDataSource: { updateMany: jest.Mock };
    clientDataSourceId: { findMany: jest.Mock };
  };

  beforeEach(() => {
    walkLogin.mockResolvedValue({ kind: "AGENCY", accessToken: "t", managerCustomerId: "7770002222" });
    resolvedFrom.mockReturnValue({
      kind: "AGENCY",
      token: "agency-token",
      developerToken: "plat-dev",
      managerCustomerId: "7770002222",
      credentialKey: "AGENCY:a1",
    });
    db.clientDataSourceId.findMany.mockResolvedValue([]);
  });

  it("agencyManagerLogin resolves the agency's own Ads login (pinned AGENCY)", async () => {
    const m = await agencyManagerLogin("agency_b");
    expect(walkLogin).toHaveBeenCalledWith({ agencyId: "agency_b", service: "GOOGLE_ADS", pinned: "AGENCY" });
    expect(m).toEqual({
      managerId: "7770002222",
      pinned: "AGENCY",
      headers: {
        Authorization: "Bearer agency-token",
        "developer-token": "plat-dev",
        "login-customer-id": "7770002222",
        "Content-Type": "application/json",
      },
    });
  });

  it("request goes to customers/<agencyManager>/customerClientLinks:mutate with login-customer-id = agency manager", async () => {
    const m = await agencyManagerLogin("agency_b");
    const res = await sendAdsLinkRequestFrom(m, "c_b", "123-456-7890");
    expect(res.status).toBe("PENDING");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/customers\/7770002222\/customerClientLinks:mutate$/);
    expect(init.headers).toMatchObject({ "login-customer-id": "7770002222", Authorization: "Bearer agency-token" });
    expect(addId).toHaveBeenCalledWith(expect.anything(), "c_b", "GOOGLE_ADS", "1234567890");
    // No other active Ads id on the client: the source runs on the agency login.
    expect(db.clientDataSource.updateMany).toHaveBeenCalledWith({
      where: { clientAccountId: "c_b", service: "GOOGLE_ADS" },
      data: { pinned: "AGENCY" },
    });
  });

  it("keeps the pin alone when the client already has another active Ads id", async () => {
    db.clientDataSourceId.findMany.mockResolvedValue([{ externalId: "9998887777" }]);
    await sendAdsLinkRequestFrom(await agencyManagerLogin("agency_b"), "c_b", "1234567890");
    expect(db.clientDataSource.updateMany).not.toHaveBeenCalled();
  });

  it("a grey manager never pins the source", async () => {
    await sendAdsLinkRequest("c_b", "1234567890");
    expect(db.clientDataSource.updateMany).not.toHaveBeenCalled();
  });

  it("OUTBOUND_MODE=off refuses before any fetch", async () => {
    process.env.OUTBOUND_MODE = "off";
    const m = await agencyManagerLogin("agency_b");
    await expect(sendAdsLinkRequestFrom(m, "c_b", "1234567890")).rejects.toBeInstanceOf(OutboundBlockedError);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(addId).not.toHaveBeenCalled();
  });

  it("another client's id is refused", async () => {
    owner.mockResolvedValue({ clientAccountId: "c_a", agencyId: "agency_a" });
    const m = await agencyManagerLogin("agency_b");
    await expect(sendAdsLinkRequestFrom(m, "c_b", "1234567890")).rejects.toBeInstanceOf(DataSourceIdTakenError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("readAdsLinkStatusFrom stores ACTIVE, querying the agency manager", async () => {
    owner.mockResolvedValue({ clientAccountId: "c_b", agencyId: "agency_b" });
    fetchMock.mockResolvedValue(ok({ results: [{ customerClientLink: { status: "ACTIVE" } }] }));
    const m = await agencyManagerLogin("agency_b");
    expect(await readAdsLinkStatusFrom(m, "c_b", "123-456-7890")).toBe("ACTIVE");
    expect(setStatus).toHaveBeenCalledWith(expect.anything(), "c_b", "1234567890", "ACTIVE");
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/customers\/7770002222\/googleAds:search$/);
    expect(fetchMock.mock.calls[0][1].headers).toMatchObject({ "login-customer-id": "7770002222" });
  });
});

describe("refreshPendingAdsLinks (LSA tick, at most once a day per pending id)", () => {
  const NOW = new Date("2026-12-02T12:00:00Z");
  const due = (externalId: string, clientAccountId: string) => ({ externalId, dataSource: { clientAccountId } });

  beforeEach(() => {
    logins.mockImplementation(async (ids: string[]) => new Map(ids.map((id) => [id, { ok: true, kind: id === "c_own" ? "AGENCY" : "GREY" }])));
  });

  it("asks only for active, non-ACTIVE ids not checked in the last 24 hours", async () => {
    await refreshPendingAdsLinks(NOW);
    const where = idRows.mock.calls[0][0].where;
    expect(where).toMatchObject({ service: "GOOGLE_ADS", active: true });
    expect(where.OR).toEqual([{ linkStatus: null }, { linkStatus: { not: "ACTIVE" } }]);
    expect(where.AND[0].OR[1]).toEqual({ linkCheckedAt: { lt: new Date(NOW.getTime() - 24 * 60 * 60 * 1000) } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("ids on another login (or none) are only stamped linkCheckedAt, so the next tick doesn't select them again", async () => {
    logins.mockImplementation(
      async (ids: string[]) =>
        new Map(ids.map((id) => [id, id === "c_none" ? { ok: false, code: "not_connected" } : { ok: true, kind: "AGENCY" }])),
    );
    idRows.mockResolvedValue([due("1111111111", "c_own"), due("2222222222", "c_none")]);
    const db = prisma as unknown as { clientDataSourceId: { updateMany: jest.Mock } };
    expect(await refreshPendingAdsLinks(NOW)).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.clientDataSourceId.updateMany).toHaveBeenCalledWith({
      where: { service: "GOOGLE_ADS", externalId: { in: ["1111111111", "2222222222"] } },
      data: { linkCheckedAt: NOW },
    });
    expect(setStatus).not.toHaveBeenCalled();
  });

  it("checks a grey-login pending id with one manager-level query and stores the answer; skips own logins", async () => {
    idRows.mockResolvedValue([due("1234567890", "c_b"), due("2222222222", "c_own")]);
    fetchMock.mockResolvedValue(ok({ results: [{ customerClientLink: { status: "ACTIVE" } }] }));
    expect(await refreshPendingAdsLinks(NOW)).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/customers\/5550001111\/googleAds:search$/);
    expect(setStatus).toHaveBeenCalledWith(expect.anything(), "c_b", "1234567890", "ACTIVE", NOW);
  });

  it("never throws: a Google failure is logged and the round goes on", async () => {
    idRows.mockResolvedValue([due("1234567890", "c_b"), due("3333333333", "c_b")]);
    fetchMock
      .mockResolvedValueOnce({ ok: false, status: 500, headers: new Headers(), text: async () => "boom" })
      .mockResolvedValueOnce(ok({ results: [] }));
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    expect(await refreshPendingAdsLinks(NOW)).toBe(1);
    expect(setStatus).toHaveBeenCalledWith(expect.anything(), "c_b", "3333333333", "NONE", NOW);
    spy.mockRestore();
  });
});
