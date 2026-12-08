/**
 * @jest-environment node
 */
// Task 6: agency reporting logins (connect, store, token) and who may start the connect.
const users: Record<string, { role: string; isActive: boolean }> = {};
const rows: Record<string, { id: string; agencyId: string; accountEmail: string; status: string; lastError: string | null; secretsEnc: string; oauthClientId: string | null; scopes: string[] }> = {};

jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn(async ({ where }: { where: { id: string } }) => users[where.id] ?? null) },
    agencyGoogleLogin: {
      findMany: jest.fn(async ({ where }: { where: { agencyId: string } }) =>
        Object.values(rows).filter((r) => r.agencyId === where.agencyId),
      ),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => rows[where.id] ?? null),
      upsert: jest.fn(async ({ where, create, update }: { where: { agencyId_accountEmail: { agencyId: string; accountEmail: string } }; create: Record<string, unknown>; update: Record<string, unknown> }) => {
        const k = where.agencyId_accountEmail;
        const hit = Object.values(rows).find((r) => r.agencyId === k.agencyId && r.accountEmail === k.accountEmail);
        if (hit) return Object.assign(hit, update);
        const id = `agl_${Object.keys(rows).length + 1}`;
        rows[id] = { id, lastError: null, ...(create as object) } as (typeof rows)[string];
        return rows[id];
      }),
      updateMany: jest.fn(async ({ where, data }: { where: { id: string; status?: string }; data: Record<string, unknown> }) => {
        const r = rows[where.id];
        if (!r || (where.status && r.status !== where.status)) return { count: 0 };
        Object.assign(r, data);
        return { count: 1 };
      }),
    },
  },
}));
jest.mock("@/lib/agents/security/crypto", () => ({
  encryptKey: (s: string) => `enc:${s}`,
  decryptKey: (s: string) => s.replace(/^enc:/, ""),
}));
jest.mock("@/lib/notifications/discord", () => ({ notifyDiscord: jest.fn(async () => {}) }));

const portalAuth = jest.fn();
const authFn = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth, auth: authFn, agencyAuth: jest.fn() }));

import prisma from "@/lib/prisma";
import {
  REPORTING_SCOPES,
  signAgencyGoogleState,
  signClientGoogleState,
  signReportingLoginState,
  verifyAgencyGoogleState,
  verifyClientGoogleState,
  verifyReportingLoginState,
} from "@/lib/agencies/google-oauth";
import { ClientLoginError, clearLoginCache } from "@/lib/platform/client-login";
import { listReportingLogins, reportingLoginToken, saveReportingLogin } from "../reporting-logins";
import { startReportingLogin } from "@/actions/agency-workspace";

const ENV = { ...process.env };
const fetchMock = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  for (const k of Object.keys(rows)) delete rows[k];
  for (const k of Object.keys(users)) delete users[k];
  clearLoginCache();
  process.env.AUTH_SECRET = "test-secret";
  process.env.PLATFORM_GOOGLE_CLIENT_ID = "plat-id";
  process.env.PLATFORM_GOOGLE_CLIENT_SECRET = "plat-secret";
  process.env.NEXT_PUBLIC_APP_URL = "https://app.example.test";
  global.fetch = fetchMock as unknown as typeof fetch;
});
afterAll(() => {
  process.env = ENV;
});

describe("reporting login state", () => {
  it("round-trips", () => {
    const s = signReportingLoginState({ agencyId: "agA", userId: "u1", host: "portal" });
    expect(verifyReportingLoginState(s)).toEqual({ agencyId: "agA", userId: "u1", host: "portal" });
  });
  it("never verifies as an agency or client state, and they never verify as it", () => {
    const rl = signReportingLoginState({ agencyId: "agA", userId: "u1", host: "admin" });
    expect(verifyAgencyGoogleState(rl)).toBeNull();
    expect(verifyClientGoogleState(rl)).toBeNull();
    const ag = signAgencyGoogleState({ agencyId: "agA", service: "GOOGLE_GBP", userId: "u1" });
    const cl = signClientGoogleState({ clientAccountId: "c1", service: "GOOGLE_GBP", linkId: "l1" });
    expect(verifyReportingLoginState(ag)).toBeNull();
    expect(verifyReportingLoginState(cl)).toBeNull();
    expect(verifyReportingLoginState("garbage")).toBeNull();
  });
  it("asks for every read scope plus openid email", () => {
    for (const s of ["openid", "email", "business.manage", "adwords", "analytics.readonly", "webmasters.readonly"]) {
      expect(REPORTING_SCOPES).toContain(s);
    }
  });
});

describe("startReportingLogin", () => {
  const staff = { userId: "s1", agencyId: "agA", agencyRole: "STAFF", viewer: "agency", canWrite: true };

  it("agency B's staff cannot start it for agency A", async () => {
    portalAuth.mockResolvedValue({ ...staff, agencyId: "agB" });
    await expect(startReportingLogin("agA")).rejects.toThrow("Forbidden");
  });
  it("a read-only team MEMBER in the portal is refused", async () => {
    portalAuth.mockResolvedValue({ agencyId: "agA", viewer: "team", userId: "admin1", teamRole: "MEMBER", canWrite: false });
    await expect(startReportingLogin("agA")).rejects.toThrow("Only admins and managers can change this");
  });
  it("a team MANAGER in the agency's portal gets an admin state (the callback's team path)", async () => {
    portalAuth.mockResolvedValue({ agencyId: "agA", viewer: "team", userId: "t1", teamRole: "MANAGER", canWrite: true });
    const { url } = await startReportingLogin("agA");
    const state = new URL(url).searchParams.get("state") as string;
    expect(verifyReportingLoginState(state)).toEqual({ agencyId: "agA", userId: "t1", host: "admin" });
  });
  it("a team MANAGER whose picked agency is another one is Forbidden", async () => {
    portalAuth.mockResolvedValue({ agencyId: "agB", viewer: "team", userId: "t1", teamRole: "MANAGER", canWrite: true });
    await expect(startReportingLogin("agA")).rejects.toThrow("Forbidden");
  });
  it("the agency's own STAFF succeed, with a Google URL carrying a portal state", async () => {
    portalAuth.mockResolvedValue(staff);
    const { url } = await startReportingLogin("agA");
    const state = new URL(url).searchParams.get("state") as string;
    expect(url).toContain("accounts.google.com");
    expect(verifyReportingLoginState(state)).toEqual({ agencyId: "agA", userId: "s1", host: "portal" });
  });
  it.each(["ADMIN", "MANAGER"])("an active team %s succeeds with an admin state", async (role) => {
    portalAuth.mockResolvedValue(null);
    authFn.mockResolvedValue({ user: { id: "t1" } });
    users.t1 = { role, isActive: true };
    const { url } = await startReportingLogin("agA");
    const state = new URL(url).searchParams.get("state") as string;
    expect(verifyReportingLoginState(state)).toEqual({ agencyId: "agA", userId: "t1", host: "admin" });
  });
  it("a team MEMBER is refused", async () => {
    portalAuth.mockResolvedValue(null);
    authFn.mockResolvedValue({ user: { id: "t1" } });
    users.t1 = { role: "MEMBER", isActive: true };
    await expect(startReportingLogin("agA")).rejects.toThrow("Forbidden");
  });
  it("an inactive ADMIN is refused", async () => {
    portalAuth.mockResolvedValue(null);
    authFn.mockResolvedValue({ user: { id: "t1" } });
    users.t1 = { role: "ADMIN", isActive: false };
    await expect(startReportingLogin("agA")).rejects.toThrow("Forbidden");
  });
  it("nobody signed in, or an unknown user, is refused", async () => {
    portalAuth.mockResolvedValue(null);
    authFn.mockResolvedValue(null);
    await expect(startReportingLogin("agA")).rejects.toThrow("Forbidden");
    authFn.mockResolvedValue({ user: { id: "ghost" } });
    await expect(startReportingLogin("agA")).rejects.toThrow("Forbidden");
  });
});

describe("saveReportingLogin / listReportingLogins", () => {
  const grant = { refreshToken: "rt-1", accessToken: null, email: "Reports@Agency.test", oauthClientId: "plat-id" };

  it("upserts on (agency, address): a second connect replaces the grant, not the row", async () => {
    const a = await saveReportingLogin("agA", grant);
    const b = await saveReportingLogin("agA", { ...grant, refreshToken: "rt-2" });
    expect(b).toBe(a);
    expect(Object.keys(rows)).toHaveLength(1);
    expect(rows[a]).toMatchObject({ status: "CONNECTED", scopes: REPORTING_SCOPES.split(" "), oauthClientId: "plat-id" });
    expect(JSON.parse(rows[a].secretsEnc.replace(/^enc:/, ""))).toMatchObject({ refreshToken: "rt-2" });
  });
  it("refuses a grant with no address", async () => {
    await expect(saveReportingLogin("agA", { ...grant, email: null })).rejects.toThrow();
  });
  it("lists only that agency's logins, without secrets", async () => {
    await saveReportingLogin("agA", grant);
    await saveReportingLogin("agB", { ...grant, email: "other@b.test" });
    const list = await listReportingLogins("agA");
    expect(list).toHaveLength(1);
    expect(list[0]).toEqual({ id: expect.any(String), accountEmail: "reports@agency.test", status: "CONNECTED" });
    expect(JSON.stringify(list)).not.toContain("rt-1");
  });
});

describe("reportingLoginToken", () => {
  it("refreshes with the platform client and caches the token", async () => {
    const id = await saveReportingLogin("agA", { refreshToken: "rt-1", accessToken: null, email: "a@a.test", oauthClientId: "plat-id" });
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ access_token: "at-1", expires_in: 3600 }), text: async () => "" });
    expect(await reportingLoginToken(id)).toBe("at-1");
    expect(await reportingLoginToken(id)).toBe("at-1");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("invalid_grant marks the row BROKEN with the reason and throws broken", async () => {
    const id = await saveReportingLogin("agA", { refreshToken: "rt-1", accessToken: null, email: "a@a.test", oauthClientId: "plat-id" });
    fetchMock.mockResolvedValue({ ok: false, status: 400, text: async () => '{"error":"invalid_grant"}', json: async () => ({}) });
    const err = await reportingLoginToken(id).catch((e) => e);
    expect(err).toBeInstanceOf(ClientLoginError);
    expect(err).toMatchObject({ code: "broken", step: "AGENCY" });
    expect(rows[id]).toMatchObject({ status: "BROKEN", lastError: expect.any(String) });
    expect(JSON.stringify(err)).not.toContain("rt-1");
  });
  it("a BROKEN row throws broken without calling Google", async () => {
    const id = await saveReportingLogin("agA", { refreshToken: "rt-1", accessToken: null, email: "a@a.test", oauthClientId: "plat-id" });
    rows[id].status = "BROKEN";
    await expect(reportingLoginToken(id)).rejects.toMatchObject({ code: "broken" });
    expect(fetchMock).not.toHaveBeenCalled();
    void prisma;
  });
});
