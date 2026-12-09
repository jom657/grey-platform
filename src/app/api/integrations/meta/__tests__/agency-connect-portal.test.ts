jest.mock("@/lib/auth", () => ({ auth: jest.fn(), agencyAuth: jest.fn(), portalAuth: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { user: { findUnique: jest.fn() }, agency: { findUnique: jest.fn() } },
}));
jest.mock("@/lib/app-url", () => ({ appUrl: (p: string) => `http://localhost:3000${p}` }));
jest.mock("@/lib/meta/graph", () => ({ isMetaConfigured: jest.fn(() => true) }));
jest.mock("@/lib/meta/oauth", () => ({
  AGENCY_META_PURPOSE: "agency-meta",
  buildMetaAuthUrl: (state: string) => `https://facebook.example/dialog?state=${state}`,
  exchangeCodeForUserToken: jest.fn(() => Promise.resolve("user-token")),
  listPages: jest.fn(() => Promise.resolve([{ id: "p1", name: "Page One" }])),
}));
jest.mock("@/lib/meta/connection", () => ({ saveMetaPage: jest.fn(), savePendingUserToken: jest.fn() }));
jest.mock("@/lib/meta/connect-messages", () => ({ metaConnectErrorCode: jest.fn(() => "x") }));
jest.mock("@/lib/agencies/connections", () => ({ saveConnection: jest.fn() }));
jest.mock("@/lib/platform-health/after-fix", () => ({ reconcileAfterFix: jest.fn() }));

import { NextRequest } from "next/server";
import { agencyAuth, auth, portalAuth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { isMetaConfigured } from "@/lib/meta/graph";
import { saveConnection } from "@/lib/agencies/connections";
import { signOAuthState, verifyOAuthState } from "@/lib/oauth-state";
import { GET as connect } from "../agency/connect/route";
import { GET as callback } from "../oauth/callback/route";

const connectReq = (q: string) => new NextRequest(`http://localhost:3000/api/integrations/meta/agency/connect?${q}`);
const stateOf = (res: Response) =>
  verifyOAuthState("agency-meta", new URL(res.headers.get("location") ?? "").searchParams.get("state") ?? "");
const finish = (s: { clientAccountId: string; userId: string; extra?: Record<string, string> }) =>
  callback(
    new NextRequest(
      `http://localhost:3000/api/integrations/meta/oauth/callback?state=${encodeURIComponent(signOAuthState("agency-meta", s))}&code=c`,
    ),
  );

beforeAll(() => {
  process.env.AUTH_SECRET = "test-secret";
});

beforeEach(() => {
  jest.clearAllMocks();
  (auth as jest.Mock).mockResolvedValue(null);
  (agencyAuth as jest.Mock).mockResolvedValue(null);
  (portalAuth as jest.Mock).mockResolvedValue(null);
  (prisma.agency.findUnique as jest.Mock).mockImplementation(({ where }: { where: { id: string } }) =>
    Promise.resolve({ id: where.id }),
  );
});

describe("connect", () => {
  test("an agency session uses the session's agency, never the query's", async () => {
    (agencyAuth as jest.Mock).mockResolvedValue({ userId: "staff-b", agencyId: "agency-b", agencyRole: "STAFF" });
    const res = await connect(connectReq("agencyId=agency-a"));
    expect(stateOf(res)).toEqual({ clientAccountId: "agency-b", userId: "staff-b", extra: { host: "portal" } });
  });

  test("a team viewer from the portal uses the picked agency", async () => {
    (portalAuth as jest.Mock).mockResolvedValue({
      viewer: "team",
      userId: "admin-1",
      agencyId: "agency-b",
      teamRole: "MANAGER",
      canWrite: true,
    });
    const res = await connect(connectReq("host=portal&agencyId=agency-a"));
    expect(stateOf(res)).toEqual({ clientAccountId: "agency-b", userId: "admin-1", extra: { host: "portal" } });
  });

  test("a team MEMBER in the portal can't connect", async () => {
    (portalAuth as jest.Mock).mockResolvedValue({
      viewer: "team",
      userId: "m",
      agencyId: "agency-b",
      teamRole: "MEMBER",
      canWrite: false,
    });
    expect((await connect(connectReq("host=portal"))).status).toBe(403);
  });

  test("the team's agency page keeps the query's agency", async () => {
    (auth as jest.Mock).mockResolvedValue({ user: { id: "admin-1" } });
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: "MEMBER" });
    const res = await connect(connectReq("agencyId=agency-a"));
    expect(stateOf(res)).toEqual({ clientAccountId: "agency-a", userId: "admin-1", extra: { host: "admin" } });
  });

  test("no agency or team session (signed out, or a CLIENT) is sent to sign in; from the portal it's a 403", async () => {
    const res = await connect(connectReq("agencyId=agency-a"));
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location") ?? "").pathname).toBe("/login");
    expect((await connect(connectReq("host=portal"))).status).toBe(403);
  });

  test("unconfigured from the portal goes back to the settings tab", async () => {
    (agencyAuth as jest.Mock).mockResolvedValue({ userId: "staff-b", agencyId: "agency-b", agencyRole: "STAFF" });
    (isMetaConfigured as jest.Mock).mockReturnValueOnce(false);
    const res = await connect(connectReq(""));
    expect(res.headers.get("location")).toBe("http://localhost:3000/portal/settings?tab=accounts&meta=not_configured");
  });
});

describe("callback", () => {
  test("an agency session saves for its own agency and returns to the settings tab", async () => {
    (portalAuth as jest.Mock).mockResolvedValue({
      viewer: "agency",
      userId: "staff-b",
      agencyId: "agency-b",
      agencyRole: "STAFF",
      canWrite: true,
    });
    const res = await finish({ clientAccountId: "agency-b", userId: "staff-b", extra: { host: "portal" } });
    expect(res.headers.get("location")).toBe("http://localhost:3000/portal/settings?tab=accounts&meta=connected");
    expect(saveConnection).toHaveBeenCalledWith("agency-b", "META", { userToken: "user-token" }, "Page One");
  });

  test("refuses when the session agency differs from the state", async () => {
    (portalAuth as jest.Mock).mockResolvedValue({
      viewer: "team",
      userId: "admin-1",
      agencyId: "agency-a",
      teamRole: "ADMIN",
      canWrite: true,
    });
    const res = await finish({ clientAccountId: "agency-b", userId: "admin-1", extra: { host: "portal" } });
    expect(res.headers.get("location")).toBe("http://localhost:3000/portal/settings?tab=accounts&meta=error");
    expect(saveConnection).not.toHaveBeenCalled();
  });

  test("a state with no host keeps the team path and the agency page", async () => {
    (auth as jest.Mock).mockResolvedValue({ user: { id: "admin-1" } });
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: "ADMIN" });
    const res = await finish({ clientAccountId: "agency-b", userId: "admin-1" });
    expect(res.headers.get("location")).toBe("http://localhost:3000/admin/agencies/agency-b?meta=connected");
    expect(portalAuth).not.toHaveBeenCalled();
  });
});
