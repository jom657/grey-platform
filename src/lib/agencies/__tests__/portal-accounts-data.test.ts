/**
 * @jest-environment node
 */
// Task 11: what the agency's Connected accounts tab and Clients page read about its own logins.
const connFindMany = jest.fn();
const loginFindMany = jest.fn();
const leadFindMany = jest.fn(async () => []);
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    agencyConnection: { findMany: connFindMany },
    agencyGoogleLogin: { findMany: loginFindMany },
    callrailLead: { findMany: jest.fn(() => { throw new Error("CallrailLead must be read through tenantDb"); }) },
  },
}));
const tenantDb = jest.fn((agencyId: string) => ({ agencyId, callrailLead: { findMany: leadFindMany } }));
jest.mock("@/lib/tenant/db", () => ({ tenantDb: (id: string) => tenantDb(id) }));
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
      leadProblems: [],
    });
    expect(data.reportingLogins).toEqual([{ id: "l1", accountEmail: "seo@agency.test", status: "CONNECTED" }]);
    expect(JSON.stringify(data)).not.toContain("info@team.marketing");
  });
});

describe("lead problems", () => {
  it("are the session agency's, allow-listed: no error text, no caller name or number", async () => {
    connFindMany.mockResolvedValue([]);
    loginFindMany.mockResolvedValue([]);
    const when = new Date("2026-12-01T10:00:00Z");
    // Even if a row came back with more fields, only the allow-list reaches the props.
    leadFindMany.mockResolvedValue([
      { id: "l1", status: "FAILED", error: "Whapi 401", callerName: "Sam Smith", callerNumber: "+15551234567", callStartedAt: when, clientAccount: { businessName: "Acme", contactEmail: "x@y.z" } },
    ] as never);
    const data = await loadPortalAccounts("agB");
    const args = (leadFindMany.mock.calls[0] as unknown as [{ where: unknown; select: Record<string, unknown> }])[0];
    // Scoped by tenantDb (it adds the clientAccount.agencyId filter), not by a hand-written filter.
    expect(tenantDb).toHaveBeenCalledWith("agB");
    expect(args.where).not.toHaveProperty("clientAccount");
    expect(Object.keys(args.select).sort()).toEqual(["callStartedAt", "clientAccount", "id", "status"]);
    expect(data.agency.leadProblems).toEqual([{ id: "l1", status: "FAILED", callStartedAt: when, clientAccount: { businessName: "Acme" } }]);
    const json = JSON.stringify(data);
    for (const bad of ["Whapi 401", "Sam Smith", "+15551234567", "x@y.z"]) expect(json).not.toContain(bad);
  });
});

describe("loadBrokenOwnLogins", () => {
  it("lists BROKEN logins and ones made on an old Google app", async () => {
    connFindMany.mockResolvedValue([
      { service: "GOOGLE_GBP", status: "BROKEN", oauthClientId: null },
      { service: "GOOGLE_ADS", status: "CONNECTED", oauthClientId: "old" },
      { service: "CALLRAIL", status: "CONNECTED", oauthClientId: null },
    ]);
    await expect(loadBrokenOwnLogins("agA", "agency")).resolves.toEqual(["GOOGLE_GBP", "GOOGLE_ADS"]);
    expect(connFindMany.mock.calls[0][0].where).toEqual({ agencyId: "agA" });
  });

  it("leaves out a broken LSA portal session for an agency viewer; a team viewer keeps it", async () => {
    connFindMany.mockResolvedValue([
      { service: "LSA_PORTAL", status: "BROKEN", oauthClientId: null },
      { service: "CALLRAIL", status: "BROKEN", oauthClientId: null },
    ]);
    await expect(loadBrokenOwnLogins("agA", "agency")).resolves.toEqual(["CALLRAIL"]);
    await expect(loadBrokenOwnLogins("agA", "team")).resolves.toEqual(["LSA_PORTAL", "CALLRAIL"]);
  });
});
