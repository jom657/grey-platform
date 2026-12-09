jest.mock("@/lib/auth", () => ({ auth: jest.fn(), agencyAuth: jest.fn(), portalAuth: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { user: { findUnique: jest.fn() }, agency: { findUnique: jest.fn() } },
}));
jest.mock("@/lib/app-url", () => ({ appUrl: (p: string) => `http://localhost:3000${p}` }));
jest.mock("@/lib/agencies/connections", () => ({ saveConnection: jest.fn() }));
jest.mock("@/lib/agencies/google", () => ({ clearAgencyGoogleCache: jest.fn() }));
jest.mock("@/lib/agencies/mailbox", () => ({ saveAgencyMailbox: jest.fn() }));
jest.mock("@/lib/clients/sync-magnet", () => ({ pushAgencyGbpIds: jest.fn(() => Promise.resolve()) }));
jest.mock("@/lib/agencies/sign-in-links", () => ({
  LINK_USER_PREFIX: "link:",
  REPORTING_LINK_SERVICE: "REPORTING",
  claimSignInLink: jest.fn(),
  findOpenSignInLinkById: jest.fn(),
  hasWorkingClientConnection: jest.fn(),
  hasWorkingConnection: jest.fn(),
  saveClientGrant: jest.fn(),
}));
jest.mock("@/lib/agency-workspace/team-access", () => ({ teamMayConnectReportingLogin: jest.fn() }));
jest.mock("@/lib/agency-workspace/reporting-logins", () => ({ saveReportingLogin: jest.fn() }));
jest.mock("@/lib/platform/client-login", () => ({ dropClientLoginToken: jest.fn() }));
jest.mock("@/lib/platform-health/after-fix", () => ({
  agencyFixSelectors: jest.fn(() => []),
  clientFixSelectors: jest.fn(() => []),
  reconcileAfterFix: jest.fn(),
}));
jest.mock("@/lib/agencies/google-oauth", () => {
  const actual = jest.requireActual("@/lib/agencies/google-oauth");
  return {
    ...actual,
    exchangeAgencyGoogleCode: jest.fn(),
  };
});

import { NextRequest } from "next/server";
import { agencyAuth, auth, portalAuth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { saveConnection } from "@/lib/agencies/connections";
import {
  agencyScopesFor,
  exchangeAgencyGoogleCode,
  signAgencyGoogleState,
  type AgencyGoogleState,
} from "@/lib/agencies/google-oauth";
import { GET } from "../callback/route";

const callback = (s: AgencyGoogleState, code = "the-code") =>
  GET(
    new NextRequest(
      `http://localhost:3000/api/integrations/google/oauth/callback?state=${encodeURIComponent(signAgencyGoogleState(s))}&code=${code}`,
    ),
  );

const grant = () => ({
  refreshToken: "rt",
  accessToken: null,
  email: null,
  oauthClientId: "platform",
  scopes: agencyScopesFor("GOOGLE_ADS").split(" "),
});

beforeAll(() => {
  process.env.AUTH_SECRET = "test-secret";
});

beforeEach(() => {
  jest.clearAllMocks();
  (auth as jest.Mock).mockResolvedValue(null);
  (agencyAuth as jest.Mock).mockResolvedValue(null);
  (portalAuth as jest.Mock).mockResolvedValue(null);
  (prisma.agency.findUnique as jest.Mock).mockImplementation(({ where }: { where: { id: string } }) =>
    Promise.resolve({ id: where.id, kind: "WHITE_LABEL" }),
  );
  (exchangeAgencyGoogleCode as jest.Mock).mockResolvedValue(grant());
});

const adsState = (over: Partial<AgencyGoogleState> = {}): AgencyGoogleState => ({
  agencyId: "agency-b",
  service: "GOOGLE_ADS",
  userId: "staff-b",
  managerCustomerId: "1234567890",
  host: "portal",
  ...over,
});

test("an agency session saves for its own agency and goes back to the settings tab", async () => {
  (portalAuth as jest.Mock).mockResolvedValue({
    viewer: "agency",
    userId: "staff-b",
    agencyId: "agency-b",
    agencyRole: "STAFF",
    canWrite: true,
  });
  const res = await callback(adsState());
  expect(res.headers.get("location")).toBe("http://localhost:3000/portal/settings?tab=accounts&google=connected");
  expect(saveConnection).toHaveBeenCalledWith(
    "agency-b",
    "GOOGLE_ADS",
    { refreshToken: "rt", managerCustomerId: "1234567890" },
    "Manager account 1234567890",
    "platform",
  );
});

test("callback refuses when the session agency differs from state", async () => {
  // A team viewer who switched agency between starting and finishing.
  (portalAuth as jest.Mock).mockResolvedValue({
    viewer: "team",
    userId: "staff-b",
    agencyId: "agency-a",
    teamRole: "ADMIN",
    canWrite: true,
  });
  const res = await callback(adsState());
  expect(res.headers.get("location")).toBe("http://localhost:3000/portal/settings?tab=accounts&google=error");
  expect(exchangeAgencyGoogleCode).not.toHaveBeenCalled();
  expect(saveConnection).not.toHaveBeenCalled();
});

test("refuses another user than the one who started it", async () => {
  (portalAuth as jest.Mock).mockResolvedValue({
    viewer: "agency",
    userId: "someone-else",
    agencyId: "agency-b",
    agencyRole: "OWNER",
    canWrite: true,
  });
  const res = await callback(adsState());
  expect(res.headers.get("location")).toBe("http://localhost:3000/portal/settings?tab=accounts&google=error");
  expect(saveConnection).not.toHaveBeenCalled();
});

test("a team MEMBER in the portal (canWrite false) is refused", async () => {
  (portalAuth as jest.Mock).mockResolvedValue({
    viewer: "team",
    userId: "staff-b",
    agencyId: "agency-b",
    teamRole: "MEMBER",
    canWrite: false,
  });
  const res = await callback(adsState());
  expect(res.headers.get("location")).toBe("http://localhost:3000/portal/settings?tab=accounts&google=error");
  expect(saveConnection).not.toHaveBeenCalled();
});

test("a team ADMIN in the portal on the same agency saves", async () => {
  (portalAuth as jest.Mock).mockResolvedValue({
    viewer: "team",
    userId: "admin-1",
    agencyId: "agency-b",
    teamRole: "ADMIN",
    canWrite: true,
  });
  const res = await callback(adsState({ userId: "admin-1" }));
  expect(res.headers.get("location")).toBe("http://localhost:3000/portal/settings?tab=accounts&google=connected");
  expect(saveConnection).toHaveBeenCalled();
});

test("missing scope from the portal saves nothing", async () => {
  (portalAuth as jest.Mock).mockResolvedValue({
    viewer: "agency",
    userId: "staff-b",
    agencyId: "agency-b",
    agencyRole: "STAFF",
    canWrite: true,
  });
  (exchangeAgencyGoogleCode as jest.Mock).mockResolvedValue({ ...grant(), scopes: [] });
  const res = await callback(adsState());
  expect(res.headers.get("location")).toBe("http://localhost:3000/portal/settings?tab=accounts&google=missing_scope");
  expect(saveConnection).not.toHaveBeenCalled();
});

test("an admin-host state (or one with no host) keeps the team path and the agency page redirect", async () => {
  (auth as jest.Mock).mockResolvedValue({ user: { id: "admin-1" } });
  (prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: "ADMIN" });
  const res = await callback(adsState({ userId: "admin-1", host: undefined }));
  expect(res.headers.get("location")).toBe("http://localhost:3000/admin/agencies/agency-b?google=connected");
  expect(portalAuth).not.toHaveBeenCalled();
});

test("an agency session can't finish an admin-host state", async () => {
  // auth() is null for AGENCY users: the team path sends them to sign-in, nothing saved.
  (agencyAuth as jest.Mock).mockResolvedValue({ userId: "staff-b", agencyId: "agency-b", agencyRole: "STAFF" });
  const res = await callback(adsState({ host: "admin" }));
  expect(res.headers.get("location")).toContain("/login");
  expect(saveConnection).not.toHaveBeenCalled();
});
