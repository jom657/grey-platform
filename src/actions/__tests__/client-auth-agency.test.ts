// Agency users sign in by emailed code, like clients. Their code goes out only
// as the platform grey sender (info@team.marketing; CLAUDE.md grey-label rule 2),
// never Magnet's Gmail. Local dev also logs it.
const findUnique = jest.fn();
const count = jest.fn(async () => 0);
const create = jest.fn();
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { user: { findUnique }, emailVerificationCode: { count, create, findFirst: jest.fn(), update: jest.fn() } },
}));
const sendEmail = jest.fn().mockResolvedValue({ success: true });
jest.mock("@/lib/email", () => ({ sendEmail, TEAM_EMAIL: "team" }));
const emailContextForUser = jest.fn(async () => ({ projectId: "p1" }));
const emailBrandForUser = jest.fn(async (ctx: unknown) => (ctx === "team" ? null : { name: "Bravo Digital", logoUrl: null }));
jest.mock("@/lib/email-context", () => ({ emailContextForUser, emailBrandForUser }));
jest.mock("@/lib/platform/sender", () => ({ agencyIdForContext: jest.fn(async () => "ag_b") }));

import { requestClientCode } from "../client-auth";
import { signBrandToken } from "@/lib/platform/brand-link";

const ENV = { ...process.env };
beforeEach(() => {
  jest.clearAllMocks();
  process.env = { ...ENV };
});
afterAll(() => {
  process.env = ENV;
});

it("sends an active agency user's code through the platform sender only", async () => {
  findUnique.mockResolvedValue({ id: "u1", role: "AGENCY", isActive: true, agencyId: "ag1" });
  await expect(requestClientCode("owner@acme.test")).resolves.toMatchObject({ success: true });
  expect(create).toHaveBeenCalledTimes(1);
  expect(sendEmail).toHaveBeenCalledTimes(1);
  expect(sendEmail.mock.calls[0][0]).toMatchObject({ to: "owner@acme.test", context: "team" });
  expect(emailContextForUser).not.toHaveBeenCalled();
});

it("still answers generic success when the platform sender isn't connected", async () => {
  findUnique.mockResolvedValue({ id: "u1", role: "AGENCY", isActive: true, agencyId: "ag1" });
  sendEmail.mockResolvedValueOnce({ success: false, error: "Platform sender not connected" });
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  await expect(requestClientCode("owner@acme.test")).resolves.toMatchObject({ success: true });
  warn.mockRestore();
});

it("logs the code only in local development", async () => {
  findUnique.mockResolvedValue({ id: "u1", role: "AGENCY", isActive: true, agencyId: "ag1" });
  const info = jest.spyOn(console, "info").mockImplementation(() => {});
  (process.env as Record<string, string>).NODE_ENV = "development";
  await requestClientCode("owner@acme.test");
  expect(info.mock.calls.flat().join(" ")).toMatch(/\b\d{6}\b/);
  info.mockClear();
  (process.env as Record<string, string>).NODE_ENV = "production";
  await requestClientCode("owner@acme.test");
  expect(info.mock.calls.flat().join(" ")).not.toMatch(/\b\d{6}\b/);
  info.mockRestore();
});

it("does nothing for an agency user without an agency", async () => {
  findUnique.mockResolvedValue({ id: "u1", role: "AGENCY", isActive: true, agencyId: null });
  await expect(requestClientCode("x@y.test")).resolves.toMatchObject({ success: true });
  expect(create).not.toHaveBeenCalled();
});

it("emails CLIENT users as their project's agency (context from the user, Task E1)", async () => {
  findUnique.mockResolvedValue({ id: "c1", role: "CLIENT", isActive: true, agencyId: null });
  await requestClientCode("c@d.test");
  expect(create).toHaveBeenCalledTimes(1);
  expect(sendEmail).toHaveBeenCalledTimes(1);
  // The client asked for the code: "requested" mail (not held by the notice).
  expect(emailContextForUser).toHaveBeenCalledWith("c1", null, "requested");
  expect(sendEmail.mock.calls[0][0].context).toEqual({ projectId: "p1" });
  // E2: the code email carries that agency's brand.
  expect(sendEmail.mock.calls[0][0].react.props.brandName).toBe("Bravo Digital");
});

it("no sender: anyone without the address's signed link gets the generic answer (no enumeration)", async () => {
  process.env.AUTH_SECRET = "E2_test_secret";
  findUnique.mockResolvedValue({ id: "c1", role: "CLIENT", isActive: true, agencyId: null });
  sendEmail.mockResolvedValue({ success: false, error: "Agency sender not connected", noSender: true });
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  await expect(requestClientCode("c@d.test")).resolves.toMatchObject({ success: true });
  await expect(requestClientCode("c@d.test", "ag_b")).resolves.toMatchObject({ success: true });
  await expect(requestClientCode("c@d.test", signBrandToken("ag_b", "x@y.test"))).resolves.toMatchObject({ success: true });
  await expect(requestClientCode("c@d.test", signBrandToken("ag_other", "c@d.test"))).resolves.toMatchObject({ success: true });
  warn.mockRestore();
});

it("no sender: the address's own signed welcome link shows 'contact your agency'", async () => {
  process.env.AUTH_SECRET = "E2_test_secret";
  findUnique.mockResolvedValue({ id: "c1", role: "CLIENT", isActive: true, agencyId: null });
  sendEmail.mockResolvedValueOnce({ success: false, error: "Agency sender not connected", noSender: true });
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  await expect(requestClientCode("c@d.test", signBrandToken("ag_b", "c@d.test"))).resolves.toEqual({
    error: "Your sign-in email isn't set up yet, contact your agency.",
  });
  warn.mockRestore();
});

it("an agency user with no platform sender still gets the generic answer", async () => {
  findUnique.mockResolvedValue({ id: "u1", role: "AGENCY", isActive: true, agencyId: "ag1" });
  sendEmail.mockResolvedValueOnce({ success: false, error: "Platform sender not connected", noSender: true });
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  await expect(requestClientCode("owner@acme.test")).resolves.toMatchObject({ success: true });
  warn.mockRestore();
});
