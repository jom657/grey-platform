/**
 * @jest-environment node
 */
// Break-glass sign-in (Task B0). Team email (notifications, digests, sign-in
// codes) goes only from the grey PlatformConnection; with it disconnected no
// email is sent. Team members still sign in: their password sign-in never sends
// email or needs a Gmail login of any kind (there is no server-setting Gmail).
const NextAuth = jest.fn((config: unknown) => ({ handlers: {}, auth: jest.fn(), signIn: jest.fn(), signOut: jest.fn(), config }));
jest.mock("next-auth", () => ({ __esModule: true, default: (c: unknown) => NextAuth(c) }));
jest.mock("next-auth/providers/credentials", () => ({ __esModule: true, default: jest.fn((c) => c) }));

const userFindUnique = jest.fn();
const prismaMock = { user: { findUnique: userFindUnique } };
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: prismaMock, prisma: prismaMock }));
jest.mock("@/actions/client-auth", () => ({ verifyClientCode: jest.fn() }));
jest.mock("@/lib/email", () => ({ sendEmail: jest.fn() }));
jest.mock("@/lib/platform/sender", () => ({ platformSender: jest.fn(async () => null), agencySender: jest.fn() }));

import { hashSync } from "bcryptjs";
import "@/lib/auth";
import { sendEmail } from "@/lib/email";
import { platformSender } from "@/lib/platform/sender";

type Authorize = (c: Record<string, string>) => Promise<{ id: string; role: string } | null>;
const providers = (NextAuth.mock.calls[0][0] as { providers: { id?: string; authorize: Authorize }[] }).providers;
const passwordSignIn = providers.find((p) => !p.id)!.authorize;

const HASH = hashSync("correct horse", 4);
const ENV = { ...process.env };

beforeEach(() => {
  jest.clearAllMocks();
  process.env = { ...ENV, OUTBOUND_MODE: "off" };
  for (const k of ["GMAIL_CLIENT_ID", "GMAIL_CLIENT_SECRET", "GMAIL_REFRESH_TOKEN", "GMAIL_USER_EMAIL"]) delete process.env[k];
});
afterAll(() => {
  process.env = ENV;
});

it("an admin signs in with their password while no email sender exists and safe mode is off", async () => {
  userFindUnique.mockResolvedValue({ id: "u1", email: "jom@team.test", role: "ADMIN", isActive: true, password: HASH });
  const user = await passwordSignIn({ email: "jom@team.test", password: "correct horse" });
  expect(user).toMatchObject({ id: "u1", role: "ADMIN" });
  expect(sendEmail).not.toHaveBeenCalled();
  expect(platformSender).not.toHaveBeenCalled();
});

it("works for every team role (MANAGER, MEMBER)", async () => {
  for (const role of ["MANAGER", "MEMBER"]) {
    userFindUnique.mockResolvedValue({ id: "u2", email: "m@team.test", role, isActive: true, password: HASH });
    expect(await passwordSignIn({ email: "m@team.test", password: "correct horse" })).toMatchObject({ role });
  }
  expect(sendEmail).not.toHaveBeenCalled();
});

it("still refuses a wrong password, a disabled user and agency staff", async () => {
  userFindUnique.mockResolvedValue({ id: "u1", email: "jom@team.test", role: "ADMIN", isActive: true, password: HASH });
  expect(await passwordSignIn({ email: "jom@team.test", password: "nope" })).toBeNull();
  userFindUnique.mockResolvedValue({ id: "u1", email: "jom@team.test", role: "ADMIN", isActive: false, password: HASH });
  expect(await passwordSignIn({ email: "jom@team.test", password: "correct horse" })).toBeNull();
  userFindUnique.mockResolvedValue({ id: "a1", email: "o@agency.test", role: "AGENCY", isActive: true, password: HASH });
  expect(await passwordSignIn({ email: "o@agency.test", password: "correct horse" })).toBeNull();
});
