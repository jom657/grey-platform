/** @jest-environment node */
// Connecting HighLevel: only an ADMIN, and only for an install they started here in the same browser.
const auth = jest.fn();
jest.mock("@/lib/auth", () => ({ auth: () => auth() }));
const upsert = jest.fn();
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { ghlLocation: { upsert: (a: unknown) => upsert(a) } } }));
jest.mock("@/lib/agents/security/crypto", () => ({ encryptKey: (v: string) => `enc:${v}` }));
const exchangeCodeForToken = jest.fn();
jest.mock("@/lib/crm/oauth", () => ({
  ...jest.requireActual("@/lib/crm/oauth"),
  exchangeCodeForToken: (c: string) => exchangeCodeForToken(c),
}));

import { NextRequest } from "next/server";
import { GET as start } from "../start/route";
import { GET as callback } from "../callback/route";

const env = process.env;
const as = (id: string, role: string) => auth.mockResolvedValue({ user: { id, role } });
const token = { access_token: "a", refresh_token: "r", expires_in: 60, locationId: "loc1", scope: "s", userType: "Location" };

beforeEach(() => {
  jest.clearAllMocks();
  process.env = { ...env, AUTH_SECRET: "test", GHL_CLIENT_ID: "cid", GHL_CLIENT_SECRET: "cs", NEXT_PUBLIC_APP_URL: "https://app.test" };
  as("admin1", "ADMIN");
  exchangeCodeForToken.mockResolvedValue(token);
  jest.spyOn(global, "fetch").mockResolvedValue(new Response(JSON.stringify({ location: { name: "Main St" } })));
});
afterEach(() => {
  process.env = env;
  jest.restoreAllMocks();
});

const open = (site: string | null = "same-origin") =>
  start(new NextRequest("https://app.test/api/integrations/crm/oauth/start", { headers: site ? { "sec-fetch-site": site } : {} }));
async function begin() {
  const res = await open();
  const cookie = res.cookies.getAll()[0];
  const to = new URL(res.headers.get("location")!);
  return { res, cookie, to, state: to.searchParams.get("state")! };
}
const back = (query: Record<string, string>, cookie?: { name: string; value: string }) =>
  callback(
    new NextRequest(`https://app.test/api/integrations/crm/oauth/callback?${new URLSearchParams(query)}`, {
      headers: cookie ? { cookie: `${cookie.name}=${cookie.value}` } : {},
    }),
  );
const where = (res: Response) => new URL(res.headers.get("location")!);
const expectRefused = (res: Response) => {
  expect(where(res).pathname).toBe("/admin/integrations/crm");
  expect(where(res).searchParams.get("status")).toBe("error");
  expect(exchangeCodeForToken).not.toHaveBeenCalled();
  expect(upsert).not.toHaveBeenCalled();
};

it("start sends an admin to HighLevel and keeps proof in a cookie page scripts can't read", async () => {
  const { cookie, to, state } = await begin();
  expect(to.origin + to.pathname).toBe("https://marketplace.gohighlevel.com/oauth/chooselocation");
  expect(to.searchParams.get("client_id")).toBe("cid");
  expect(cookie).toMatchObject({ value: state, httpOnly: true, sameSite: "lax", maxAge: 600 });
});

it.each([["returned", true], ["left out by HighLevel", false]])("connects when the admin comes back, state %s", async (_case, returned) => {
  const { cookie, state } = await begin();
  const res = await back({ code: "c1", ...(returned ? { state } : {}) }, cookie);
  expect(where(res).searchParams.get("status")).toBe("success");
  expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { locationId: "loc1" }, create: expect.objectContaining({ accessToken: "enc:a" }) }));
  expect(res.cookies.get(cookie.name)).toMatchObject({ value: "", maxAge: 0 }); // used once
});

it("refuses an install that wasn't started here, or by someone else, or with another state", async () => {
  expectRefused(await back({ code: "c1" }));
  const { cookie } = await begin();
  expectRefused(await back({ code: "c1" }, { ...cookie, value: `${cookie.value}x` }));
  expectRefused(await back({ code: "c1", state: "other" }, cookie));
  as("admin2", "ADMIN");
  expectRefused(await back({ code: "c1" }, cookie));
});

it.each(["cross-site", "same-site", "none", null])("start leaves no proof when the click didn't come from our own page (%s)", async (site) => {
  const res = await open(site);
  expect(where(res).pathname).toBe("/admin/integrations/crm");
  expect(where(res).searchParams.get("status")).toBe("error");
  expect(res.cookies.getAll()).toEqual([]);
});

it("refuses one that took longer than ten minutes", async () => {
  const { cookie } = await begin();
  jest.spyOn(Date, "now").mockReturnValue(Date.now() + 11 * 60 * 1000);
  expectRefused(await back({ code: "c1" }, cookie));
});

it.each([["a manager", "MANAGER"], ["a member", "MEMBER"]])("403s for %s, at the start and on the way back", async (_who, role) => {
  const { cookie, state } = await begin();
  as("admin1", role);
  expect((await open()).status).toBe(403);
  expect((await back({ code: "c1", state }, cookie)).status).toBe(403);
  expect(exchangeCodeForToken).not.toHaveBeenCalled();
});

it("sends anyone signed out to sign-in, storing nothing", async () => {
  const { cookie, state } = await begin();
  auth.mockResolvedValue(null);
  expect(where(await open()).pathname).toBe("/login");
  expect(where(await back({ code: "c1", state }, cookie)).pathname).toBe("/login");
  expect(upsert).not.toHaveBeenCalled();
});

it("says so when HighLevel isn't set up", async () => {
  delete process.env.GHL_CLIENT_ID;
  expect(where(await open()).searchParams.get("status")).toBe("error");
});
