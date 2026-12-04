/**
 * @jest-environment node
 */
// Task 7: every Google property an agency's logins can see. fetch is mocked; no real Google call.
const logins: { id: string; accountEmail: string; status: "CONNECTED" | "BROKEN" }[] = [];
const resolveLogin = jest.fn();

jest.mock("@/lib/agency-workspace/reporting-logins", () => ({
  listReportingLogins: jest.fn(async () => logins),
}));
jest.mock("@/lib/platform/client-login", () => {
  const actual = jest.requireActual("@/lib/platform/client-login");
  return { ...actual, resolveLogin: (...a: unknown[]) => resolveLogin(...a) };
});
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: {} }));

import { ClientLoginError } from "@/lib/platform/client-login";
import { listAgencyProperties } from "../lister";

const fetchMock = jest.fn();
const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });

function route(opts: { gscStatus?: number; streamsFail?: boolean } = {}) {
  fetchMock.mockImplementation(async (url: string) => {
    if (url.includes("mybusinessaccountmanagement")) return json({ accounts: [{ name: "accounts/1" }] });
    if (url.includes("mybusinessbusinessinformation"))
      return json({ locations: [{ name: "locations/555", title: "JNT Dental", websiteUri: "https://www.jntdental.com/" }] });
    if (url.includes("accountSummaries"))
      return json({ accountSummaries: [{ displayName: "JNT", propertySummaries: [{ property: "properties/99", displayName: "Site" }] }] });
    if (url.includes("dataStreams"))
      return opts.streamsFail ? json({}, 500) : json({ dataStreams: [{ webStreamData: { defaultUri: "https://jntdental.com" } }] });
    if (url.includes("webmasters")) return opts.gscStatus ? json({}, opts.gscStatus) : json({ siteEntry: [{ siteUrl: "sc-domain:jntdental.com", permissionLevel: "siteOwner" }] });
    if (url.includes("listAccessibleCustomers")) return json({ resourceNames: [] });
    throw new Error(`unexpected ${url}`);
  });
}

beforeEach(() => {
  logins.length = 0;
  resolveLogin.mockReset();
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
  // Reporting logins resolve; agency connections and grey are not connected.
  resolveLogin.mockImplementation(async (t: { agencyLoginId?: string }) => {
    if (t.agencyLoginId) return { kind: "AGENCY", accessToken: "tok", accountEmail: "a@x.com", credentialKey: `AGENCY_LOGIN:${t.agencyLoginId}` };
    throw new ClientLoginError("not_connected", "GOOGLE_GBP");
  });
});

describe("listAgencyProperties", () => {
  it("lists a reporting login's GBP, GSC and GA4 properties with websites", async () => {
    logins.push({ id: "l1", accountEmail: "seo@agency.com", status: "CONNECTED" });
    route();
    const { properties, errors } = await listAgencyProperties("ag1");
    expect(errors).toEqual([]);
    const by = Object.fromEntries(properties.map((p) => [p.service, p]));
    expect(properties.every((p) => p.via.kind === "reporting" && p.viaLabel === "seo@agency.com")).toBe(true);
    expect(by.GOOGLE_GBP).toMatchObject({ externalId: "555", website: "https://www.jntdental.com/" });
    expect(by.GOOGLE_GSC).toMatchObject({ externalId: "sc-domain:jntdental.com" });
    expect(by.GOOGLE_GA).toMatchObject({ externalId: "99", website: "https://jntdental.com" });
    expect(properties).toHaveLength(3);
  });

  it("keeps a GA property with website null when its dataStreams call fails", async () => {
    logins.push({ id: "l1", accountEmail: "seo@agency.com", status: "CONNECTED" });
    route({ streamsFail: true });
    const { properties } = await listAgencyProperties("ag1");
    expect(properties.find((p) => p.service === "GOOGLE_GA")).toMatchObject({ externalId: "99", website: null });
  });

  it("puts a 403 from Search Console in errors with the login label, keeping the rest", async () => {
    logins.push({ id: "l1", accountEmail: "seo@agency.com", status: "CONNECTED" });
    route({ gscStatus: 403 });
    const { properties, errors } = await listAgencyProperties("ag1");
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ viaLabel: "seo@agency.com", via: { kind: "reporting", loginId: "l1" } });
    expect(properties.map((p) => p.service).sort()).toEqual(["GOOGLE_GA", "GOOGLE_GBP"]);
  });

  it("does not call a broken reporting login and reports it", async () => {
    logins.push({ id: "l2", accountEmail: "old@agency.com", status: "BROKEN" });
    route();
    const { properties, errors } = await listAgencyProperties("ag1");
    expect(properties).toEqual([]);
    expect(errors).toHaveLength(1);
    expect(errors[0].viaLabel).toBe("old@agency.com");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("skips an unconnected grey account silently and lists the agency's own GBP login", async () => {
    resolveLogin.mockImplementation(async (t: { pinned?: string; service: string }) => {
      if (t.pinned === "AGENCY" && t.service === "GOOGLE_GBP") return { kind: "AGENCY", accessToken: "tok", accountEmail: null, credentialKey: "AGENCY:x" };
      throw new ClientLoginError("not_connected", t.service as "GOOGLE_GBP");
    });
    route();
    const { properties, errors } = await listAgencyProperties("ag1");
    expect(errors).toEqual([]);
    expect(properties).toHaveLength(1);
    expect(properties[0]).toMatchObject({ service: "GOOGLE_GBP", via: { kind: "agency_service", service: "GOOGLE_GBP" }, viaLabel: "Agency Business Profile login" });
  });

  it("sends the developer token on a reporting login's Ads call and returns the customer", async () => {
    process.env.PLATFORM_GOOGLE_ADS_DEVELOPER_TOKEN = "dev-tok";
    try {
      logins.push({ id: "l1", accountEmail: "seo@agency.com", status: "CONNECTED" });
      route();
      fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
        if (url.includes("listAccessibleCustomers")) {
          expect((init?.headers as Record<string, string>)["developer-token"]).toBe("dev-tok");
          return json({ resourceNames: ["customers/1234567890"] });
        }
        if (url.includes("mybusinessaccountmanagement")) return json({ accounts: [] });
        if (url.includes("accountSummaries")) return json({});
        if (url.includes("webmasters")) return json({});
        throw new Error(`unexpected ${url}`);
      });
      const { properties, errors } = await listAgencyProperties("ag1");
      expect(errors).toEqual([]);
      expect(properties).toEqual([
        expect.objectContaining({ service: "GOOGLE_ADS", externalId: "1234567890", via: { kind: "reporting", loginId: "l1" } }),
      ]);
    } finally {
      delete process.env.PLATFORM_GOOGLE_ADS_DEVELOPER_TOKEN;
    }
  });

  it("sends the developer token and manager id on the grey Ads call", async () => {
    process.env.PLATFORM_GOOGLE_ADS_DEVELOPER_TOKEN = "dev-tok";
    try {
      resolveLogin.mockImplementation(async (t: { pinned?: string; service: string }) => {
        if (t.pinned === "GREY" && t.service === "GOOGLE_ADS")
          return { kind: "GREY", accessToken: "tok", accountEmail: null, managerCustomerId: "999", credentialKey: "GREY:g" };
        throw new ClientLoginError("not_connected", t.service as "GOOGLE_GBP");
      });
      let headers: Record<string, string> = {};
      fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
        if (!url.includes("googleAds:search")) throw new Error(`unexpected ${url}`);
        headers = init?.headers as Record<string, string>;
        return json({ results: [{ customerClient: { id: "555", descriptiveName: "Acme" } }] });
      });
      const { properties } = await listAgencyProperties("ag1");
      expect(headers["developer-token"]).toBe("dev-tok");
      expect(headers["login-customer-id"]).toBe("999");
      expect(properties).toEqual([expect.objectContaining({ service: "GOOGLE_ADS", externalId: "555", via: { kind: "grey" } })]);
    } finally {
      delete process.env.PLATFORM_GOOGLE_ADS_DEVELOPER_TOKEN;
    }
  });

  it("never has more than 4 calls in flight for one login, GA streams included", async () => {
    logins.push({ id: "l1", accountEmail: "seo@agency.com", status: "CONNECTED" });
    let active = 0;
    let max = 0;
    const props = Array.from({ length: 12 }, (_, i) => ({ property: `properties/${100 + i}`, displayName: `P${i}` }));
    fetchMock.mockImplementation(async (url: string) => {
      active++;
      max = Math.max(max, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      if (url.includes("mybusinessaccountmanagement")) return json({ accounts: [] });
      if (url.includes("accountSummaries")) return json({ accountSummaries: [{ propertySummaries: props }] });
      if (url.includes("dataStreams")) return json({ dataStreams: [{ webStreamData: { defaultUri: "https://x.com" } }] });
      if (url.includes("webmasters")) return json({ siteEntry: [] });
      if (url.includes("listAccessibleCustomers")) return json({ resourceNames: [] });
      throw new Error(`unexpected ${url}`);
    });
    const { properties } = await listAgencyProperties("ag1");
    expect(properties.filter((p) => p.service === "GOOGLE_GA")).toHaveLength(12);
    expect(max).toBeLessThanOrEqual(4);
    expect(max).toBeGreaterThan(1);
  });
});
