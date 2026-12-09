jest.mock("@/lib/auth", () => ({ auth: jest.fn(), agencyAuth: jest.fn(), portalAuth: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { user: { findUnique: jest.fn() }, agency: { findUnique: jest.fn() } },
}));
jest.mock("@/lib/agencies/google-oauth", () => {
  const actual = jest.requireActual("@/lib/agencies/google-oauth");
  return {
    ...actual,
    googleClientFor: jest.fn(() => ({ id: "platform", clientId: "c", clientSecret: "s" })),
    buildAgencyGoogleAuthUrl: jest.fn((_service: string, state: string) => `https://accounts.example/auth?state=${state}`),
  };
});

import { NextRequest } from "next/server";
import { agencyAuth, auth, portalAuth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { googleClientFor, verifyAgencyGoogleState } from "@/lib/agencies/google-oauth";
import { GET } from "../connect/route";

const req = (q: string) => new NextRequest(`http://localhost:3000/api/integrations/google/connect?${q}`);
const stateOf = (res: Response) => {
  const loc = res.headers.get("location") ?? "";
  return verifyAgencyGoogleState(new URL(loc).searchParams.get("state") ?? "");
};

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
});

test("an agency user's connect uses their own agency, never the query's", async () => {
  (agencyAuth as jest.Mock).mockResolvedValue({ userId: "staff-b", agencyId: "agency-b", agencyRole: "STAFF" });
  const res = await GET(req("service=GOOGLE_GBP&agencyId=agency-a"));
  expect(res.status).toBe(307);
  expect(stateOf(res)).toEqual({ agencyId: "agency-b", service: "GOOGLE_GBP", userId: "staff-b", host: "portal" });
  expect(prisma.agency.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "agency-b" } }));
  expect(prisma.agency.findUnique).not.toHaveBeenCalledWith(expect.objectContaining({ where: { id: "agency-a" } }));
});

test("a team viewer from the portal connects the agency picked in the switcher, not the query's", async () => {
  (portalAuth as jest.Mock).mockResolvedValue({
    viewer: "team",
    userId: "admin-1",
    agencyId: "agency-b",
    teamRole: "ADMIN",
    canWrite: true,
  });
  const res = await GET(req("service=GOOGLE_GMAIL&host=portal&agencyId=agency-a"));
  expect(stateOf(res)).toEqual({ agencyId: "agency-b", service: "GOOGLE_GMAIL", userId: "admin-1", host: "portal" });
});

test("a team MEMBER in the portal can't connect", async () => {
  (portalAuth as jest.Mock).mockResolvedValue({
    viewer: "team",
    userId: "member-1",
    agencyId: "agency-b",
    teamRole: "MEMBER",
    canWrite: false,
  });
  const res = await GET(req("service=GOOGLE_GBP&host=portal"));
  expect(res.status).toBe(403);
});

test("the team's agency page keeps the query's agency and host admin", async () => {
  (auth as jest.Mock).mockResolvedValue({ user: { id: "admin-1" } });
  (prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: "MANAGER" });
  const res = await GET(req("service=GOOGLE_ADS&agencyId=agency-a&managerCustomerId=123-456-7890"));
  expect(stateOf(res)).toEqual({
    agencyId: "agency-a",
    service: "GOOGLE_ADS",
    userId: "admin-1",
    managerCustomerId: "1234567890",
    host: "admin",
  });
});

test("no session (or a CLIENT: auth() null, no agency or portal session) is sent to sign in, as before", async () => {
  const res = await GET(req("service=GOOGLE_GBP&agencyId=agency-a"));
  expect(res.status).toBe(307);
  expect(res.headers.get("location")).toBe("http://localhost:3000/login");
  expect(prisma.agency.findUnique).not.toHaveBeenCalled();
});

test("unconfigured client from the portal goes back to the portal settings tab", async () => {
  (agencyAuth as jest.Mock).mockResolvedValue({ userId: "staff-b", agencyId: "agency-b", agencyRole: "OWNER" });
  (googleClientFor as jest.Mock).mockReturnValueOnce(null);
  const res = await GET(req("service=GOOGLE_GBP"));
  expect(res.headers.get("location")).toBe("http://localhost:3000/portal/settings?tab=accounts&google=not_configured");
});
