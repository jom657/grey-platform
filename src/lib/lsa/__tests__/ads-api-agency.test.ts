/**
 * @jest-environment node
 */
// Every LSA customer runs on its agency's own Ads login and manager account,
// Magnet's included, with the platform developer token (Task B0).
jest.mock("@/lib/agencies/google", () => ({
  agencyForLsaCustomer: jest.fn(async () => null),
  getAgencyGoogleToken: jest.fn(async () => "agency-token"),
  agencyManagerId: jest.fn(async () => "999"),
  dropAgencyGoogleToken: jest.fn(),
}));

import { AgencyConnectionError } from "@/lib/agencies/connections";
import { agencyForLsaCustomer, agencyManagerId, getAgencyGoogleToken } from "@/lib/agencies/google";
import { downloadRecording, searchLeads } from "../ads-api";
import { fetchAccountReport } from "../api";

const agencyFor = agencyForLsaCustomer as jest.Mock;
const fetchMock = jest.fn();
const ENV = { ...process.env };

const headers = () => fetchMock.mock.calls[0][1].headers as Record<string, string>;

beforeEach(() => {
  jest.clearAllMocks();
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ results: [] }),
    arrayBuffer: async () => new ArrayBuffer(0),
    text: async () => "",
  });
  global.fetch = fetchMock as unknown as typeof fetch;
  agencyFor.mockResolvedValue(null);
  (getAgencyGoogleToken as jest.Mock).mockResolvedValue("agency-token");
  process.env.PLATFORM_GOOGLE_ADS_DEVELOPER_TOKEN = "plat-dev";
  // The removed env names must not be read even when still set somewhere.
  process.env.GOOGLE_LSA_MANAGER_CUSTOMER_ID = "111-222-3333";
  process.env.GOOGLE_ADS_DEVELOPER_TOKEN = "old-magnet-dev";
});
afterAll(() => {
  process.env = ENV;
});

it("a white-label customer uses the agency's token and manager id", async () => {
  agencyFor.mockResolvedValue("a1");
  await searchLeads("111");
  expect(agencyFor).toHaveBeenCalledWith("111");
  expect(headers()).toMatchObject({
    Authorization: "Bearer agency-token",
    "login-customer-id": "999",
    "developer-token": "plat-dev",
  });
});

it("a white-label customer with no login fails and never uses our token", async () => {
  agencyFor.mockResolvedValue("a1");
  (getAgencyGoogleToken as jest.Mock).mockRejectedValue(new AgencyConnectionError("GOOGLE_ADS", "K"));
  await expect(searchLeads("111")).rejects.toBeInstanceOf(AgencyConnectionError);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("a Magnet customer uses Magnet's own Ads connection and manager account", async () => {
  agencyFor.mockResolvedValue("agency_magnet");
  (agencyManagerId as jest.Mock).mockImplementation(async (id: string) => (id === "agency_magnet" ? "6530692280" : "999"));
  await searchLeads("111");
  expect(getAgencyGoogleToken).toHaveBeenCalledWith("agency_magnet", "GOOGLE_ADS");
  expect(headers()).toMatchObject({ "login-customer-id": "6530692280", "developer-token": "plat-dev" });
});

it("a customer on no client runs on the house agency's connection, never an env login", async () => {
  (agencyManagerId as jest.Mock).mockResolvedValue("999");
  await searchLeads("111");
  expect(getAgencyGoogleToken).toHaveBeenCalledWith("agency_magnet", "GOOGLE_ADS");
  expect(headers()["login-customer-id"]).toBe("999");
});

it("Magnet with no Ads connection fails and calls nothing", async () => {
  agencyFor.mockResolvedValue("agency_magnet");
  (getAgencyGoogleToken as jest.Mock).mockRejectedValue(new AgencyConnectionError("GOOGLE_ADS", "Magnet"));
  await expect(searchLeads("111")).rejects.toBeInstanceOf(AgencyConnectionError);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("the Local Services report uses the agency's manager id", async () => {
  agencyFor.mockResolvedValue("a1");
  fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ accountReports: [] }), text: async () => "" });
  await fetchAccountReport("555", "2026-01-01", "2026-01-31", { bypassCache: true });
  expect(decodeURIComponent(fetchMock.mock.calls[0][0])).toContain("manager_customer_id:999");
  expect(headers().Authorization).toBe("Bearer agency-token");
});

it("downloadRecording uses the customer's login", async () => {
  agencyFor.mockResolvedValue("a1");
  await downloadRecording("https://ads.google.com/rec", "111");
  expect(headers().Authorization).toBe("Bearer agency-token");
});
