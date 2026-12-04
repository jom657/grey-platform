/**
 * @jest-environment node
 */
// The platform GBP account card: connect (?for=gbp) and callback. Signs in on the
// GBP OAuth client and saves PlatformConnection GOOGLE_GBP. ADMIN only. Jom, 2026-12-05.
const saved: Array<{ service: string; secrets: unknown; email: string | null }> = [];
let sessionUser: { id: string } | null = { id: "u_admin" };
let role = "ADMIN";

jest.mock("@/lib/auth", () => ({ auth: jest.fn(async () => (sessionUser ? { user: sessionUser } : null)) }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { user: { findUnique: jest.fn(async () => ({ role })) } },
}));
jest.mock("@/lib/app-url", () => ({ appUrl: (p: string) => `https://app.test${p}` }));
jest.mock("@/lib/agencies/google", () => ({ clearAgencyGoogleCache: jest.fn() }));
jest.mock("@/lib/platform-health/after-fix", () => ({ PLATFORM_FIX_SELECTORS: [], reconcileAfterFix: jest.fn(async () => {}) }));
jest.mock("@/lib/platform/client-login", () => ({ clearLoginCache: jest.fn() }));
jest.mock("@/lib/platform/connections", () => ({
  PlatformMailboxTakenError: class extends Error {},
  PlatformConnectionError: class extends Error {},
  getPlatformConnection: jest.fn(),
  markPlatformConnectionBroken: jest.fn(),
  savePlatformConnection: jest.fn(async (service: string, secrets: unknown, email: string | null) => {
    saved.push({ service, secrets, email });
  }),
}));

import { NextRequest } from "next/server";
import { GET as connect } from "@/app/api/integrations/platform-google/connect/route";
import { GET as callback } from "@/app/api/integrations/platform-google/callback/route";
import { signPlatformGbpState } from "../gbp-account";
import { signPlatformGoogleState } from "../google";

const ENV = { ...process.env };
const fetchMock = jest.fn();
const idToken = (email: string) => `x.${Buffer.from(JSON.stringify({ email, email_verified: true })).toString("base64url")}.y`;

beforeEach(() => {
  saved.length = 0;
  sessionUser = { id: "u_admin" };
  role = "ADMIN";
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
  process.env.AUTH_SECRET = "secret";
  process.env.NEXT_PUBLIC_APP_URL = "https://app.test";
  process.env.PLATFORM_GOOGLE_CLIENT_ID = "plat-id";
  process.env.PLATFORM_GOOGLE_CLIENT_SECRET = "plat-secret";
  process.env.PLATFORM_GBP_CLIENT_ID = "gbp-id";
  process.env.PLATFORM_GBP_CLIENT_SECRET = "gbp-secret";
});
afterAll(() => {
  process.env = ENV;
});

const req = (url: string) => new NextRequest(url);

describe("connect", () => {
  it("?for=gbp sends an admin to Google on the GBP client, business.manage only", async () => {
    const res = await connect(req("https://app.test/api/integrations/platform-google/connect?for=gbp"));
    const url = new URL(res.headers.get("location") as string);
    expect(url.searchParams.get("client_id")).toBe("gbp-id");
    expect(url.searchParams.get("scope")).toBe("openid email https://www.googleapis.com/auth/business.manage");
    expect(url.searchParams.get("redirect_uri")).toBe("https://app.test/api/integrations/platform-google/callback");
  });

  it("without ?for=gbp it's the platform Google account, as before", async () => {
    const res = await connect(req("https://app.test/api/integrations/platform-google/connect"));
    expect(new URL(res.headers.get("location") as string).searchParams.get("client_id")).toBe("plat-id");
  });

  it("no GBP client set: back to the page with gbp_not_configured", async () => {
    delete process.env.PLATFORM_GBP_CLIENT_SECRET;
    const res = await connect(req("https://app.test/api/integrations/platform-google/connect?for=gbp"));
    expect(res.headers.get("location")).toContain("platform=gbp_not_configured");
  });

  it("a non-admin is refused", async () => {
    role = "MANAGER";
    const res = await connect(req("https://app.test/api/integrations/platform-google/connect?for=gbp"));
    expect(res.status).toBe(403);
  });
});

describe("callback", () => {
  const cb = (state: string) => callback(req(`https://app.test/api/integrations/platform-google/callback?code=c&state=${encodeURIComponent(state)}`));

  it("a GBP state exchanges on the GBP client and saves GOOGLE_GBP", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ refresh_token: "rt", id_token: idToken("info@example.com") }),
    });
    const res = await cb(signPlatformGbpState("u_admin"));
    expect(res.headers.get("location")).toBe("https://app.test/admin/agencies?platform=gbp_connected");
    expect(new URLSearchParams(fetchMock.mock.calls[0][1].body).get("client_id")).toBe("gbp-id");
    expect(saved).toEqual([{ service: "GOOGLE_GBP", secrets: { refreshToken: "rt" }, email: "info@example.com" }]);
  });

  it("a failed exchange saves nothing and shows gbp_error", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 400, json: async () => ({}) });
    const res = await cb(signPlatformGbpState("u_admin"));
    expect(res.headers.get("location")).toContain("platform=gbp_error");
    expect(saved).toEqual([]);
  });

  it("another user's GBP state is refused", async () => {
    const res = await cb(signPlatformGbpState("u_other"));
    expect(res.status).toBe(403);
    expect(saved).toEqual([]);
  });

  it("a platform Google state never saves GOOGLE_GBP", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ refresh_token: "rt", id_token: idToken("info@team.example") }),
    });
    jest.spyOn(await import("../google"), "platformAccountAllowed").mockResolvedValue(true);
    await cb(signPlatformGoogleState("u_admin"));
    expect(saved.map((s) => s.service)).toEqual(["GOOGLE"]);
    expect(new URLSearchParams(fetchMock.mock.calls[0][1].body).get("client_id")).toBe("plat-id");
  });
});
