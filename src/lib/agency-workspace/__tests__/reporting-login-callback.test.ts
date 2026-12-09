/**
 * @jest-environment node
 */
// Task 6: the Google callback's reporting-login branch checks who is signed in before exchanging the code.
const userRow: { value: { role: string; isActive: boolean } | null } = { value: { role: "ADMIN", isActive: true } };
const authFn = jest.fn();
const agencyAuth = jest.fn();
const portalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ auth: authFn, agencyAuth, portalAuth }));
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { user: { findUnique: jest.fn(async () => userRow.value) }, agency: { findUnique: jest.fn() } } }));
jest.mock("@/lib/app-url", () => ({ appUrl: (p: string) => new URL(p, "https://app.example.test") }));
jest.mock("@/lib/agencies/connections", () => ({ saveConnection: jest.fn() }));
jest.mock("@/lib/agencies/google", () => ({ clearAgencyGoogleCache: jest.fn() }));
jest.mock("@/lib/agencies/mailbox", () => ({ saveAgencyMailbox: jest.fn() }));
jest.mock("@/lib/clients/sync-magnet", () => ({ pushAgencyGbpIds: jest.fn() }));
const findLink = jest.fn();
const claimLink = jest.fn();
jest.mock("@/lib/agencies/sign-in-links", () => ({
  LINK_USER_PREFIX: "link:",
  REPORTING_LINK_SERVICE: "REPORTING",
  findOpenSignInLinkById: findLink,
  claimSignInLink: claimLink,
}));
jest.mock("@/lib/platform-health/after-fix", () => ({ agencyFixSelectors: jest.fn(), clientFixSelectors: jest.fn(), reconcileAfterFix: jest.fn() }));
jest.mock("@/lib/platform/client-login", () => ({ dropClientLoginToken: jest.fn() }));
const exchange = jest.fn();
jest.mock("@/lib/agencies/google-oauth", () => ({
  ...jest.requireActual("@/lib/agencies/google-oauth"),
  exchangeGoogleCode: exchange,
}));
const saveReportingLogin = jest.fn();
jest.mock("@/lib/agency-workspace/reporting-logins", () => ({ saveReportingLogin }));

import { NextRequest } from "next/server";
import { signReportingLoginState, verifyReportingLoginState } from "@/lib/agencies/google-oauth";
import { GET } from "@/app/api/integrations/google/oauth/callback/route";

const req = (state: string) => new NextRequest(`https://app.example.test/api/integrations/google/oauth/callback?code=c&state=${encodeURIComponent(state)}`);
const loc = (r: Response) => r.headers.get("location") ?? "";

beforeEach(() => {
  jest.clearAllMocks();
  userRow.value = { role: "ADMIN", isActive: true };
  portalAuth.mockResolvedValue(null);
  process.env.AUTH_SECRET = "test-secret";
  exchange.mockResolvedValue({ refreshToken: "rt", accessToken: null, email: "a@a.test", oauthClientId: "plat-id" });
  saveReportingLogin.mockResolvedValue("agl1");
});

describe("reporting login callback", () => {
  it("portal: matching staff saves and redirects to /portal/add-clients?google=ok", async () => {
    agencyAuth.mockResolvedValue({ userId: "s1", agencyId: "agA", agencyRole: "STAFF" });
    const r = await GET(req(signReportingLoginState({ agencyId: "agA", userId: "s1", host: "portal" })));
    expect(loc(r)).toContain("/portal/add-clients");
    expect(loc(r)).toContain("google=ok");
    expect(saveReportingLogin).toHaveBeenCalledWith("agA", expect.objectContaining({ refreshToken: "rt" }));
  });
  it("portal: staff of another agency are refused before the code is exchanged", async () => {
    agencyAuth.mockResolvedValue({ userId: "s1", agencyId: "agB", agencyRole: "STAFF" });
    const r = await GET(req(signReportingLoginState({ agencyId: "agA", userId: "s1", host: "portal" })));
    expect(loc(r)).toContain("google=error");
    expect(exchange).not.toHaveBeenCalled();
    expect(saveReportingLogin).not.toHaveBeenCalled();
  });
  it("portal: a different user than the one who started it is refused", async () => {
    agencyAuth.mockResolvedValue({ userId: "s2", agencyId: "agA", agencyRole: "STAFF" });
    const r = await GET(req(signReportingLoginState({ agencyId: "agA", userId: "s1", host: "portal" })));
    expect(loc(r)).toContain("google=error");
    expect(exchange).not.toHaveBeenCalled();
  });
  it("portal: a team viewer with write rights in the same agency saves", async () => {
    agencyAuth.mockResolvedValue(null);
    portalAuth.mockResolvedValue({ viewer: "team", userId: "ad1", agencyId: "agA", teamRole: "ADMIN", canWrite: true });
    const r = await GET(req(signReportingLoginState({ agencyId: "agA", userId: "ad1", host: "portal" })));
    expect(loc(r)).toContain("/portal/add-clients");
    expect(loc(r)).toContain("google=ok");
    expect(saveReportingLogin).toHaveBeenCalledWith("agA", expect.objectContaining({ refreshToken: "rt" }));
  });
  it.each([
    ["a MEMBER (no write rights)", { viewer: "team", userId: "ad1", agencyId: "agA", teamRole: "MEMBER", canWrite: false }],
    ["a viewer who switched to another agency", { viewer: "team", userId: "ad1", agencyId: "agB", teamRole: "ADMIN", canWrite: true }],
    ["another team user", { viewer: "team", userId: "ad2", agencyId: "agA", teamRole: "ADMIN", canWrite: true }],
  ])("portal: %s is refused before the code is exchanged", async (_n, me) => {
    agencyAuth.mockResolvedValue(null);
    portalAuth.mockResolvedValue(me);
    const r = await GET(req(signReportingLoginState({ agencyId: "agA", userId: "ad1", host: "portal" })));
    expect(loc(r)).toContain("google=error");
    expect(exchange).not.toHaveBeenCalled();
    expect(saveReportingLogin).not.toHaveBeenCalled();
  });
  it("admin: matching team user saves and redirects to the agency's add-clients page", async () => {
    authFn.mockResolvedValue({ user: { id: "t1" } });
    const r = await GET(req(signReportingLoginState({ agencyId: "agA", userId: "t1", host: "admin" })));
    expect(loc(r)).toContain("/admin/agencies/agA/add-clients");
    expect(loc(r)).toContain("google=ok");
  });
  it("admin: a MANAGER also saves", async () => {
    authFn.mockResolvedValue({ user: { id: "t1" } });
    userRow.value = { role: "MANAGER", isActive: true };
    const r = await GET(req(signReportingLoginState({ agencyId: "agA", userId: "t1", host: "admin" })));
    expect(loc(r)).toContain("google=ok");
  });
  it.each([
    ["a MEMBER", { role: "MEMBER", isActive: true }],
    ["an inactive ADMIN", { role: "ADMIN", isActive: false }],
    ["an unknown user", null],
  ])("admin: %s is refused with google=error and nothing saved", async (_n, row) => {
    authFn.mockResolvedValue({ user: { id: "t1" } });
    userRow.value = row;
    const r = await GET(req(signReportingLoginState({ agencyId: "agA", userId: "t1", host: "admin" })));
    expect(loc(r)).toContain("google=error");
    expect(exchange).not.toHaveBeenCalled();
    expect(saveReportingLogin).not.toHaveBeenCalled();
  });
  it("admin: nobody signed in, or someone else, saves nothing", async () => {
    authFn.mockResolvedValue(null);
    let r = await GET(req(signReportingLoginState({ agencyId: "agA", userId: "t1", host: "admin" })));
    expect(loc(r)).toContain("google=error");
    authFn.mockResolvedValue({ user: { id: "t9" } });
    r = await GET(req(signReportingLoginState({ agencyId: "agA", userId: "t1", host: "admin" })));
    expect(loc(r)).toContain("google=error");
    expect(exchange).not.toHaveBeenCalled();
    expect(saveReportingLogin).not.toHaveBeenCalled();
  });
  it("a failed exchange redirects with google=error and saves nothing", async () => {
    agencyAuth.mockResolvedValue({ userId: "s1", agencyId: "agA", agencyRole: "STAFF" });
    exchange.mockRejectedValue(new Error("Google token exchange failed (400)"));
    const r = await GET(req(signReportingLoginState({ agencyId: "agA", userId: "s1", host: "portal" })));
    expect(loc(r)).toContain("google=error");
    expect(saveReportingLogin).not.toHaveBeenCalled();
  });
});

// A reporting sign-in link: the agency has no platform login, so the link is the permission.
describe("reporting login from a sign-in link", () => {
  const openLink = (over: Record<string, unknown> = {}) => ({ kind: "agency", id: "l1", agencyId: "agA", service: "REPORTING", ...over });
  const linkState = (agencyId = "agA") => signReportingLoginState({ agencyId, userId: "link:l1", host: "link" });

  beforeEach(() => {
    findLink.mockResolvedValue(openLink());
    claimLink.mockResolvedValue(true);
    authFn.mockResolvedValue(null);
    agencyAuth.mockResolvedValue(null);
  });

  it("saves the agency's reporting login with nobody signed in and uses the link up", async () => {
    const r = await GET(req(linkState()));
    expect(findLink).toHaveBeenCalledWith("l1");
    expect(claimLink).toHaveBeenCalledWith("l1");
    expect(saveReportingLogin).toHaveBeenCalledWith("agA", expect.objectContaining({ refreshToken: "rt" }));
    expect(loc(r)).toContain("/connect/google/done?r=connected");
  });

  it("a used, expired or cancelled link saves nothing and the code is never exchanged", async () => {
    findLink.mockResolvedValue(null);
    const r = await GET(req(linkState()));
    expect(loc(r)).toContain("r=expired");
    expect(exchange).not.toHaveBeenCalled();
    expect(saveReportingLogin).not.toHaveBeenCalled();
  });

  it("a state naming another agency than the link's saves nothing (agency B can't use agency A's link)", async () => {
    const r = await GET(req(linkState("agB")));
    expect(loc(r)).toContain("r=expired");
    expect(exchange).not.toHaveBeenCalled();
    expect(saveReportingLogin).not.toHaveBeenCalled();
  });

  it.each([
    ["a GBP agency link", { service: "GOOGLE_GBP" }],
    ["a per-client link", { kind: "client" }],
  ])("%s can't be used as a reporting link", async (_n, over) => {
    findLink.mockResolvedValue(openLink(over));
    const r = await GET(req(linkState()));
    expect(loc(r)).toContain("r=expired");
    expect(saveReportingLogin).not.toHaveBeenCalled();
  });

  it("an unticked box on Google's screen saves nothing and leaves the link open", async () => {
    exchange.mockResolvedValue({ refreshToken: "rt", accessToken: null, email: "a@a.test", oauthClientId: "plat-id", scopes: ["openid"] });
    const r = await GET(req(linkState()));
    expect(loc(r)).toContain("r=missing_scope");
    expect(claimLink).not.toHaveBeenCalled();
    expect(saveReportingLogin).not.toHaveBeenCalled();
  });

  it("a link someone else just used saves nothing", async () => {
    claimLink.mockResolvedValue(false);
    const r = await GET(req(linkState()));
    expect(loc(r)).toContain("r=expired");
    expect(saveReportingLogin).not.toHaveBeenCalled();
  });

  it("a failed save answers error", async () => {
    saveReportingLogin.mockRejectedValue(new Error("Google didn't return the address that signed in"));
    const r = await GET(req(linkState()));
    expect(loc(r)).toContain("r=error");
  });

  it("a session state can't pose as a link state, nor a link state as a session one", () => {
    expect(verifyReportingLoginState(signReportingLoginState({ agencyId: "agA", userId: "t1", host: "link" }))).toBeNull();
    expect(verifyReportingLoginState(signReportingLoginState({ agencyId: "agA", userId: "link:l1", host: "admin" }))).toBeNull();
  });
});
