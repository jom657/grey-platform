/**
 * @jest-environment node
 */
// Task 11: what the agency's Connected accounts tab and Clients page read about its own logins.
const connFindMany = jest.fn();
const loginFindMany = jest.fn();
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { agencyConnection: { findMany: connFindMany }, agencyGoogleLogin: { findMany: loginFindMany } },
}));
jest.mock("@/lib/agencies/grey-services", () => ({
  greyServices: jest.fn(async () => ["GOOGLE_GMAIL"]),
  connectionNeedsReconnect: (_s: string, status: string, oauthClientId: string | null) => status === "CONNECTED" && oauthClientId === "old",
}));
jest.mock("@/lib/agencies/connections", () => ({ agencyWebhookUrl: (id: string, service: string) => (service === "CALLRAIL" ? `https://x/${id}` : null) }));
jest.mock("@/lib/whatsapp/group-policy", () => ({ whatsappModeFor: jest.fn(async () => "READ_ONLY") }));

import { loadBrokenOwnLogins, loadPortalAccounts } from "../portal-settings-data";

beforeEach(() => jest.clearAllMocks());

describe("loadPortalAccounts", () => {
  it("reads the session agency's rows only and returns no error text, OAuth client or grey address", async () => {
    connFindMany.mockResolvedValue([
      { id: "c1", service: "CALLRAIL", label: "Acme", status: "CONNECTED", oauthClientId: null },
      { id: "c2", service: "GOOGLE_GBP", label: "owner@agency.test", status: "CONNECTED", oauthClientId: "old" },
    ]);
    loginFindMany.mockResolvedValue([{ id: "l1", accountEmail: "seo@agency.test", status: "CONNECTED" }]);
    const data = await loadPortalAccounts("agB");
    expect(connFindMany.mock.calls[0][0].where).toEqual({ agencyId: "agB" });
    expect(connFindMany.mock.calls[0][0].select).not.toHaveProperty("lastError");
    expect(loginFindMany.mock.calls[0][0].where).toEqual({ agencyId: "agB" });
    expect(data.agency).toEqual({
      id: "agB",
      connections: [
        { service: "CALLRAIL", label: "Acme", status: "CONNECTED", reconnectNeeded: false, webhookUrl: "https://x/c1" },
        { service: "GOOGLE_GBP", label: "owner@agency.test", status: "CONNECTED", reconnectNeeded: true, webhookUrl: null },
      ],
      onPlatform: ["GOOGLE_GMAIL"],
      whatsappMode: null,
    });
    expect(data.reportingLogins).toEqual([{ id: "l1", accountEmail: "seo@agency.test", status: "CONNECTED" }]);
    expect(JSON.stringify(data)).not.toContain("info@team.marketing");
  });
});

describe("loadBrokenOwnLogins", () => {
  it("lists BROKEN logins and ones made on an old Google app", async () => {
    connFindMany.mockResolvedValue([
      { service: "GOOGLE_GBP", status: "BROKEN", oauthClientId: null },
      { service: "GOOGLE_ADS", status: "CONNECTED", oauthClientId: "old" },
      { service: "CALLRAIL", status: "CONNECTED", oauthClientId: null },
    ]);
    await expect(loadBrokenOwnLogins("agA")).resolves.toEqual(["GOOGLE_GBP", "GOOGLE_ADS"]);
    expect(connFindMany.mock.calls[0][0].where).toEqual({ agencyId: "agA" });
  });
});
