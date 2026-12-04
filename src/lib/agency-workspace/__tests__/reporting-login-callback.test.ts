/**
 * @jest-environment node
 */
// Task 6: the Google callback's reporting-login branch checks who is signed in before exchanging the code.
const userRow: { value: { role: string; isActive: boolean } | null } = { value: { role: "ADMIN", isActive: true } };
const authFn = jest.fn();
const agencyAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ auth: authFn, agencyAuth, portalAuth: jest.fn() }));
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { user: { findUnique: jest.fn(async () => userRow.value) }, agency: { findUnique: jest.fn() } } }));
jest.mock("@/lib/app-url", () => ({ appUrl: (p: string) => new URL(p, "https://app.example.test") }));
jest.mock("@/lib/agencies/connections", () => ({ saveConnection: jest.fn() }));
jest.mock("@/lib/agencies/google", () => ({ clearAgencyGoogleCache: jest.fn() }));
jest.mock("@/lib/agencies/mailbox", () => ({ saveAgencyMailbox: jest.fn() }));
jest.mock("@/lib/clients/sync-magnet", () => ({ pushAgencyGbpIds: jest.fn() }));
jest.mock("@/lib/agencies/sign-in-links", () => ({ LINK_USER_PREFIX: "link:" }));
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
import { signReportingLoginState } from "@/lib/agencies/google-oauth";
import { GET } from "@/app/api/integrations/google/oauth/callback/route";

const req = (state: string) => new NextRequest(`https://app.example.test/api/integrations/google/oauth/callback?code=c&state=${encodeURIComponent(state)}`);
const loc = (r: Response) => r.headers.get("location") ?? "";

beforeEach(() => {
  jest.clearAllMocks();
  userRow.value = { role: "ADMIN", isActive: true };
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
