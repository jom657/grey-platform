// The client's own login on the Data sources card: Google's reason in lister
// errors, unticked boxes at sign-in, and disconnecting the client's own login.
const db = {
  clientAccount: { findUnique: jest.fn() },
  clientConnection: { deleteMany: jest.fn(), findMany: jest.fn() },
  clientDataSource: { findMany: jest.fn() },
  clientDataSourceId: { findMany: jest.fn() },
  agencyGoogleLogin: { findMany: jest.fn(async () => []) },
};
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: db }));
jest.mock("@/lib/agencies/google", () => ({ clearAgencyGoogleCache: jest.fn() }));
const reconcileAfterFix = jest.fn();
jest.mock("@/lib/platform-health/after-fix", () => ({
  reconcileAfterFix: (...a: unknown[]) => reconcileAfterFix(...a),
  clientFixSelectors: (id: string) => [{ clientAccountId: id }],
}));
const dropClientLoginToken = jest.fn();
const checkClientLogin = jest.fn();
jest.mock("@/lib/platform/client-login", () => ({
  CLIENT_GOOGLE_SERVICES: ["GOOGLE_GBP", "GOOGLE_ADS", "GOOGLE_GA", "GOOGLE_GSC"],
  REPORTING_LOGIN_SERVICES: ["GOOGLE_GA", "GOOGLE_GSC"],
  checkClientLogin: (...a: unknown[]) => checkClientLogin(...a),
  dropClientLoginToken: (...a: unknown[]) => dropClientLoginToken(...a),
}));
const listVisibleFor = jest.fn();
jest.mock("@/lib/platform/visible-properties", () => ({ listVisibleProperties: (...a: unknown[]) => listVisibleFor(...a) }));
jest.mock("@/lib/agencies/google-oauth", () => ({
  googleReconnectNeeded: (_s: string, id: string | null) => id !== "plat-id",
  isPlatformGrant: (id: string | null) => id === "plat-id",
}));

import { loadDataSources, loadSourceHistory, loadVisibleProperties, removeClientLogin, withoutQueuePositions } from "../data-source-card";
import { publishBackfillSnapshot, setBackfillKick } from "@/lib/analytics-store/backfill-kick";

const { missingScopes } = jest.requireActual<typeof import("@/lib/agencies/google-oauth")>("@/lib/agencies/google-oauth");
const { googleApiErrorText } = jest.requireActual<typeof import("@/lib/platform/visible-properties")>(
  "@/lib/platform/visible-properties",
);

beforeEach(() => {
  jest.clearAllMocks();
  db.clientAccount.findUnique.mockResolvedValue({ id: "c1" });
});

describe("missingScopes", () => {
  const GA = "openid email https://www.googleapis.com/auth/analytics.readonly";

  it("names the read scope Google didn't grant; identity scopes don't count", () => {
    expect(missingScopes({ scopes: ["openid", "https://www.googleapis.com/auth/userinfo.email"] }, GA)).toEqual([
      "https://www.googleapis.com/auth/analytics.readonly",
    ]);
    expect(missingScopes({ scopes: ["openid", "https://www.googleapis.com/auth/analytics.readonly"] }, GA)).toEqual([]);
  });

  it("passes when Google didn't say what was granted", () => {
    expect(missingScopes({ scopes: null }, GA)).toEqual([]);
    expect(missingScopes({}, GA)).toEqual([]);
  });
});

describe("googleApiErrorText", () => {
  it("adds Google's own message", () => {
    const body = JSON.stringify({ error: { code: 403, message: "Request had insufficient authentication scopes.", status: "PERMISSION_DENIED" } });
    expect(googleApiErrorText("Google Analytics properties", 403, body)).toBe(
      "Google Analytics properties 403: Request had insufficient authentication scopes.",
    );
  });

  it("falls back to the status for a body that isn't Google's JSON, and trims long messages", () => {
    expect(googleApiErrorText("Search Console sites", 500, "<html>")).toBe("Search Console sites 500");
    const long = JSON.stringify({ error: { message: "x".repeat(400) } });
    expect(googleApiErrorText("Search Console sites", 403, long).length).toBeLessThan(240);
  });
});

describe("removeClientLogin", () => {
  it("deletes only that client's login for that service and re-checks health", async () => {
    db.clientConnection.deleteMany.mockResolvedValue({ count: 1 });
    expect(await removeClientLogin("c1", "GOOGLE_GA")).toEqual({ ok: true });
    expect(db.clientConnection.deleteMany).toHaveBeenCalledWith({ where: { clientAccountId: "c1", service: "GOOGLE_GA" } });
    expect(dropClientLoginToken).toHaveBeenCalledWith("c1", "GOOGLE_GA");
    expect(reconcileAfterFix).toHaveBeenCalled();
  });

  it("says so when there is nothing to disconnect, and refuses an unknown client", async () => {
    db.clientConnection.deleteMany.mockResolvedValue({ count: 0 });
    expect(await removeClientLogin("c1", "GOOGLE_GA")).toEqual({ ok: false, error: "The client has no own login for this service" });
    db.clientAccount.findUnique.mockResolvedValue(null);
    expect(await removeClientLogin("nope", "GOOGLE_GA")).toEqual({ ok: false, error: "Client not found" });
  });
});

describe("loadDataSources: the client's own login", () => {
  it("shows it even when the pin points at the agency's login", async () => {
    db.clientDataSource.findMany.mockResolvedValue([
      { service: "GOOGLE_GA", pinned: "AGENCY", agencyLoginId: null, agencyLogin: null, ids: [] },
    ]);
    db.clientConnection.findMany.mockResolvedValue([
      { service: "GOOGLE_GA", status: "CONNECTED", accountEmail: "owner@client.test", oauthClientId: "plat-id" },
      { service: "GOOGLE_GSC", status: "CONNECTED", accountEmail: null, oauthClientId: "old-client" },
    ]);
    checkClientLogin.mockResolvedValue({ ok: false, code: "not_connected" });
    const r = await loadDataSources("c1");
    if (!r.ok) throw new Error(r.error);
    const by = Object.fromEntries(r.services.map((v) => [v.service, v]));
    expect(by.GOOGLE_GA.clientLogin).toEqual({ email: "owner@client.test", working: true });
    expect(by.GOOGLE_GSC.clientLogin).toEqual({ email: null, working: false }); // made on an old OAuth client
    expect(by.GOOGLE_GBP.clientLogin).toBeNull();
  });
});

describe("loadVisibleProperties: the client's own site first", () => {
  it("lists the client's site first, tagged, and keeps the rest in Google's order", async () => {
    db.clientAccount.findUnique.mockResolvedValue({ id: "c1", website: "https://bargerroofing.com", businessName: "Barger Roofing" });
    db.clientDataSourceId.findMany.mockResolvedValue([]);
    listVisibleFor.mockResolvedValue({
      kind: "CLIENT",
      items: [
        { id: "https://tilereset.com/", label: "https://tilereset.com/" },
        { id: "https://bargerroofing.com/", label: "https://bargerroofing.com/" },
        { id: "https://bloomroofingaz.com/", label: "https://bloomroofingaz.com/" },
      ],
    });
    const r = await loadVisibleProperties("c1", "GOOGLE_GSC");
    expect(r.items.map((i) => [i.id, i.match])).toEqual([
      ["https://bargerroofing.com/", "website"],
      ["https://tilereset.com/", null],
      ["https://bloomroofingaz.com/", null],
    ]);
  });
});

describe("history loading / queued per chosen id", () => {
  afterEach(() => setBackfillKick(null));

  it("maps the backfill queue onto the client's ids; the portal copy has no place in line", async () => {
    db.clientDataSource.findMany.mockResolvedValue([
      { service: "GOOGLE_GA", ids: [{ externalId: "123", active: true, analyticsKey: 7 }] },
      { service: "GOOGLE_ADS", ids: [{ externalId: "4567890123", active: true, analyticsKey: 3 }] },
      { service: "GOOGLE_GSC", ids: [{ externalId: "https://a.test/", active: true, analyticsKey: 9 }] },
    ]);
    publishBackfillSnapshot(["3-lsa"], ["8-gbp", "7-ga4"]);
    const h = await loadSourceHistory("c1");
    expect(h).toEqual({
      GOOGLE_GA: { "123": { state: "queued", position: 2 } },
      GOOGLE_ADS: { "4567890123": { state: "running" } },
    });
    expect(withoutQueuePositions(h)).toEqual({
      GOOGLE_GA: { "123": { state: "queued", position: null } },
      GOOGLE_ADS: { "4567890123": { state: "running" } },
    });
  });
});
