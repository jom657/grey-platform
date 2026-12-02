/**
 * @jest-environment node
 */
// Every LSA customer id runs on the login of the client that lists it
// (ClientDataSourceId → resolveClientLogin: own → agency's own Ads manager → grey
// Ads manager), Magnet's included, with the platform developer token (B3). The
// end-to-end walk is in platform/__tests__/client-login-callers.test.ts.
// The id's row: its owner plus the grey Ads link status (ACTIVE unless a test says otherwise).
const linkStatus = { value: "ACTIVE" as string | null };
jest.mock("@/lib/platform/data-source-ids", () => {
  type Owner = { clientAccountId: string; agencyId: string } | null;
  const ownerOfExternalId = jest.fn<Promise<Owner>, [string, string]>(async () => null);
  return {
    ownerOfExternalId,
    externalIdRow: jest.fn(async (service: string, id: string) => {
      const o = await ownerOfExternalId(service, id);
      return o ? { ...o, externalId: id, linkStatus: linkStatus.value } : null;
    }),
  };
});
jest.mock("@/lib/platform/client-login", () => {
  class ClientLoginError extends Error {
    constructor(public code: string) {
      super(code);
    }
  }
  return {
    ClientLoginError,
    resolveClientLogin: jest.fn(),
    forgetClientLogin: jest.fn(async () => {}),
    accessTokenOf: (l: { token: string }) => l.token,
  };
});

import { ClientLoginError, forgetClientLogin, resolveClientLogin } from "@/lib/platform/client-login";
import { ownerOfExternalId } from "@/lib/platform/data-source-ids";
import { downloadRecording, resetAdsQuotaPause, searchLeads } from "../ads-api";
import { fetchAccountReport } from "../api";

const owner = ownerOfExternalId as jest.Mock;
const resolve = resolveClientLogin as jest.Mock;
const fetchMock = jest.fn();
const ENV = { ...process.env };

const headers = (i = 0) => fetchMock.mock.calls[i][1].headers as Record<string, string>;
const login = (token: string, managerCustomerId?: string) => ({
  kind: "AGENCY",
  token,
  developerToken: "plat-dev",
  ...(managerCustomerId ? { managerCustomerId } : {}),
  credentialKey: "x",
});

beforeEach(() => {
  jest.clearAllMocks();
  resetAdsQuotaPause();
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ results: [] }),
    arrayBuffer: async () => new ArrayBuffer(0),
    text: async () => "",
  });
  global.fetch = fetchMock as unknown as typeof fetch;
  owner.mockResolvedValue({ clientAccountId: "c_b", agencyId: "agency_b" });
  linkStatus.value = "ACTIVE";
  resolve.mockResolvedValue(login("agency-token", "999"));
  // The removed env names must not be read even when still set somewhere.
  process.env.GOOGLE_LSA_MANAGER_CUSTOMER_ID = "111-222-3333";
  process.env.GOOGLE_ADS_DEVELOPER_TOKEN = "old-magnet-dev";
});
afterAll(() => {
  process.env = ENV;
});

it("a customer uses its client's resolved token, manager id and the platform developer token", async () => {
  await searchLeads("111");
  expect(owner).toHaveBeenCalledWith("GOOGLE_ADS", "111");
  expect(resolve).toHaveBeenCalledWith("c_b", "GOOGLE_ADS");
  expect(headers()).toMatchObject({
    Authorization: "Bearer agency-token",
    "login-customer-id": "999",
    "developer-token": "plat-dev",
  });
});

it("a grey-only agency's client carries the grey manager id", async () => {
  resolve.mockResolvedValue({ ...login("grey-token", "5550001111"), kind: "GREY" });
  await searchLeads("111");
  expect(headers()).toMatchObject({ Authorization: "Bearer grey-token", "login-customer-id": "5550001111" });
});

it.each([null, "PENDING", "REFUSED"])(
  "a grey-manager id whose link isn't ACTIVE (%s) makes no Ads call (quota)",
  async (status) => {
    linkStatus.value = status;
    resolve.mockResolvedValue({ ...login("grey-token", "5550001111"), kind: "GREY" });
    await expect(searchLeads("111")).rejects.toMatchObject({ code: "not_connected" });
    await expect(downloadRecording("https://ads.google.com/rec", "111")).rejects.toMatchObject({ code: "not_connected" });
    expect(fetchMock).not.toHaveBeenCalled();
  },
);

it("an own-login id doesn't need a grey link", async () => {
  linkStatus.value = null;
  await searchLeads("111");
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("a Magnet customer uses its Magnet client's login, like any agency's", async () => {
  owner.mockResolvedValue({ clientAccountId: "c_magnet", agencyId: "agency_magnet" });
  resolve.mockResolvedValue(login("magnet-token", "6530692280"));
  await searchLeads("111");
  expect(resolve).toHaveBeenCalledWith("c_magnet", "GOOGLE_ADS");
  expect(headers()).toMatchObject({ "login-customer-id": "6530692280", "developer-token": "plat-dev" });
});

it("a client's own login without a manager calls its account directly (no login-customer-id)", async () => {
  resolve.mockResolvedValue({ ...login("client-token"), kind: "CLIENT" });
  await searchLeads("111");
  expect(headers()["login-customer-id"]).toBeUndefined();
  expect(headers().Authorization).toBe("Bearer client-token");
});

it("no usable login: refused, nothing reaches Google", async () => {
  resolve.mockRejectedValue(new ClientLoginError("broken", "GOOGLE_ADS"));
  await expect(searchLeads("111")).rejects.toBeInstanceOf(ClientLoginError);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("a customer id on no client has no login (no house fallback)", async () => {
  owner.mockResolvedValue(null);
  await expect(searchLeads("111")).rejects.toMatchObject({ code: "not_connected" });
  expect(resolve).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});

it("a 401 forgets the client's tokens and retries once", async () => {
  fetchMock
    .mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({}), text: async () => "" })
    .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ results: [] }), text: async () => "" });
  await searchLeads("111");
  expect(forgetClientLogin).toHaveBeenCalledWith("c_b", "GOOGLE_ADS");
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("the Local Services report uses the resolved manager id", async () => {
  fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ accountReports: [] }), text: async () => "" });
  await fetchAccountReport("555", "2026-01-01", "2026-01-31", { bypassCache: true });
  expect(decodeURIComponent(fetchMock.mock.calls[0][0])).toContain("manager_customer_id:999");
  expect(headers().Authorization).toBe("Bearer agency-token");
  expect(headers()["developer-token"]).toBe("plat-dev");
});

it("the report refuses a login without a manager account", async () => {
  resolve.mockResolvedValue({ ...login("client-token"), kind: "CLIENT" });
  await expect(fetchAccountReport("556", "2026-01-01", "2026-01-31", { bypassCache: true })).rejects.toThrow("manager");
  expect(fetchMock).not.toHaveBeenCalled();
});

it("downloadRecording uses the customer's login", async () => {
  await downloadRecording("https://ads.google.com/rec", "111");
  expect(headers().Authorization).toBe("Bearer agency-token");
});
