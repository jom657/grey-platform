/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    agency: { findMany: jest.fn() },
    agencyConnection: { findMany: jest.fn() },
    agencyGoogleLogin: { findMany: jest.fn() },
    user: { findMany: jest.fn() },
    platformConnection: { findUnique: jest.fn() },
    platformIssue: { findMany: jest.fn() },
  },
}));
jest.mock("@/lib/agencies/google-oauth", () => ({
  isPlatformGrant: (id: string | null) => id === "platform",
  googleReconnectNeeded: (service: string, id: string | null) => service.startsWith("GOOGLE_") && id !== "platform",
}));
jest.mock("@/lib/agencies/sign-in-links", () => ({ hasWorkingGoogle: jest.fn() }));

import prisma from "@/lib/prisma";
import { agencySetupSteps } from "../agency-steps";

const p = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const conn = (id: string, agencyId: string, service: string, o: Record<string, unknown> = {}) => ({
  id, agencyId, service, status: "CONNECTED", oauthClientId: "platform", ...o,
});

beforeEach(() => {
  jest.clearAllMocks();
  // Two agencies: A on its own logins, B on the platform account.
  p.agency.findMany.mockResolvedValue([
    { id: "A", replyToEmail: "hi@a.test" },
    { id: "B", replyToEmail: null },
  ]);
  p.agencyConnection.findMany.mockResolvedValue([
    conn("a1", "A", "GOOGLE_GBP"),
    conn("a2", "A", "GOOGLE_GMAIL"),
    conn("a3", "A", "GOOGLE_DRIVE"),
  ]);
  p.agencyGoogleLogin.findMany.mockResolvedValue([{ agencyId: "A", status: "CONNECTED", oauthClientId: "platform" }]);
  p.user.findMany.mockResolvedValue([{ agencyId: "A" }]);
  p.platformConnection.findUnique.mockResolvedValue({ status: "CONNECTED" });
  p.platformIssue.findMany.mockResolvedValue([]);
});

const states = (m: Map<string, { key: string; state: string }[]>, id: string) =>
  Object.fromEntries((m.get(id) ?? []).map((s) => [s.key, s.state]));

it("own logins are done; an agency on the platform account has none done", async () => {
  const m = await agencySetupSteps({ agencyId: null });
  expect(states(m, "A")).toEqual({ gbp: "OWN", reporting: "OWN", email: "OWN", drive: "OWN", owner: "OWN" });
  expect(states(m, "B")).toEqual({ gbp: "PLATFORM", reporting: "PLATFORM", email: "PLATFORM", drive: "PLATFORM", owner: "NOT_YET" });
});

it("one fixed set of queries for every agency (no per-agency queries)", async () => {
  await agencySetupSteps({ agencyId: null });
  for (const m of [p.agency.findMany, p.agencyConnection.findMany, p.agencyGoogleLogin.findMany, p.user.findMany, p.platformIssue.findMany]) {
    expect(m).toHaveBeenCalledTimes(1);
  }
});

it("a BROKEN row, a grant needing reconnect or an open login problem is broken, never the platform account", async () => {
  p.agencyConnection.findMany.mockResolvedValue([
    conn("a1", "A", "GOOGLE_GBP", { status: "BROKEN" }),
    conn("a2", "A", "GOOGLE_GMAIL", { oauthClientId: "old" }),
    conn("a3", "A", "GOOGLE_DRIVE"),
  ]);
  p.platformIssue.findMany.mockResolvedValue([{ subjectKey: "login:AgencyConnection:a3" }]);
  p.agencyGoogleLogin.findMany.mockResolvedValue([{ agencyId: "A", status: "BROKEN", oauthClientId: "platform" }]);
  const m = await agencySetupSteps({ agencyId: null });
  expect(states(m, "A")).toMatchObject({ gbp: "BROKEN", email: "BROKEN", drive: "BROKEN", reporting: "BROKEN" });
});

it("one working reporting login is enough among broken ones", async () => {
  p.agencyGoogleLogin.findMany.mockResolvedValue([
    { agencyId: "A", status: "BROKEN", oauthClientId: "platform" },
    { agencyId: "A", status: "CONNECTED", oauthClientId: "platform" },
  ]);
  expect(states(await agencySetupSteps({ agencyId: null }), "A").reporting).toBe("OWN");
});

it("own Gmail without a reply-to is No reply-to; platform account down means Not yet", async () => {
  p.agency.findMany.mockResolvedValue([{ id: "A", replyToEmail: " " }, { id: "B", replyToEmail: null }]);
  p.platformConnection.findUnique.mockResolvedValue({ status: "BROKEN" });
  const m = await agencySetupSteps({ agencyId: null });
  expect(states(m, "A").email).toBe("NO_REPLY_TO");
  expect(states(m, "B")).toMatchObject({ gbp: "NOT_YET", reporting: "NOT_YET", email: "NOT_YET", drive: "NOT_YET" });
});

it("scoped to one agency, every query is scoped", async () => {
  await agencySetupSteps({ agencyId: "B" });
  expect(p.agency.findMany.mock.calls[0][0].where).toEqual({ id: "B" });
  expect(p.agencyConnection.findMany.mock.calls[0][0].where).toMatchObject({ agencyId: "B" });
  expect(p.agencyGoogleLogin.findMany.mock.calls[0][0].where).toEqual({ agencyId: "B" });
  expect(p.platformIssue.findMany.mock.calls[0][0].where).toMatchObject({ agencyId: "B" });
});
