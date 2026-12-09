/**
 * @jest-environment node
 */
// Task B4: the agency page's Meta card. An agency's own Facebook login, on the
// platform Meta app (PLATFORM_META_APP_*); unset → refused. No real Meta calls.
jest.mock("@/lib/auth", () => ({ auth: jest.fn(), agencyAuth: jest.fn(async () => null), portalAuth: jest.fn(async () => null) }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { user: { findUnique: jest.fn() }, agency: { findUnique: jest.fn() } },
}));
jest.mock("@/lib/agencies/connections", () => ({ saveConnection: jest.fn() }));
jest.mock("@/lib/meta/connection", () => ({ saveMetaPage: jest.fn(), savePendingUserToken: jest.fn() }));

import { GET as connect } from "@/app/api/integrations/meta/agency/connect/route";
import { GET as callback } from "@/app/api/integrations/meta/oauth/callback/route";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { saveConnection } from "@/lib/agencies/connections";
import { saveMetaPage } from "@/lib/meta/connection";
import { signOAuthState } from "@/lib/oauth-state";
import { AGENCY_META_PURPOSE } from "../oauth";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const fetchMock = jest.fn();
const ENV = { ...process.env };

function graph(body: Record<string, unknown>) {
  fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
}
const go = (agencyId: string) =>
  connect(new Request(`https://app.test/api/integrations/meta/agency/connect?agencyId=${agencyId}`) as never);
const cb = (state: string) =>
  callback(new Request(`https://app.test/api/integrations/meta/oauth/callback?code=c&state=${encodeURIComponent(state)}`) as never);

beforeEach(() => {
  jest.clearAllMocks();
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
  process.env.AUTH_SECRET = "secret";
  process.env.NEXT_PUBLIC_APP_URL = "https://app.test";
  process.env.PLATFORM_META_APP_ID = "plat-meta";
  process.env.PLATFORM_META_APP_SECRET = "plat-meta-secret";
  (auth as jest.Mock).mockResolvedValue({ user: { id: "u1" } });
  db.user.findUnique.mockResolvedValue({ role: "MANAGER" });
  db.agency.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) =>
    ["agency_magnet", "agency_b"].includes(where.id) ? { id: where.id } : null,
  );
});
afterAll(() => {
  process.env = ENV;
});

it("connects through the platform Meta app, for Magnet and agency B alike", async () => {
  for (const id of ["agency_magnet", "agency_b"]) {
    const url = new URL((await go(id)).headers.get("location")!);
    expect(url.host).toBe("www.facebook.com");
    expect(url.searchParams.get("client_id")).toBe("plat-meta");
  }
});

it("refuses when the platform Meta app isn't set up", async () => {
  delete process.env.PLATFORM_META_APP_SECRET;
  expect((await go("agency_b")).headers.get("location")).toContain("/admin/agencies/agency_b?meta=not_configured");
});

it("refuses agency and client users", async () => {
  db.user.findUnique.mockResolvedValue({ role: "AGENCY" });
  expect((await go("agency_b")).status).toBe(403);
});

it("the callback saves the agency's own META login, never a client's Page", async () => {
  graph({ access_token: "short" });
  graph({ access_token: "long" });
  graph({ data: [{ id: "p1", name: "B Page", access_token: "pt" }] });
  const res = await cb(signOAuthState(AGENCY_META_PURPOSE, { clientAccountId: "agency_b", userId: "u1" }));
  expect(res.headers.get("location")).toContain("/admin/agencies/agency_b?meta=connected");
  expect(saveConnection).toHaveBeenCalledWith("agency_b", "META", { userToken: "long" }, "B Page");
  expect(saveMetaPage).not.toHaveBeenCalled();
});

it("a state started by someone else saves nothing", async () => {
  const res = await cb(signOAuthState(AGENCY_META_PURPOSE, { clientAccountId: "agency_b", userId: "someone-else" }));
  expect(res.headers.get("location")).toContain("meta=error");
  expect(saveConnection).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});
