// portalAuth(): the one context every portal entry point uses. A real AGENCY
// user gets their own agency (unchanged). An ADMIN gets a read-only preview of
// one agency as its OWNER only with a valid, unexpired preview cookie signed
// for that same admin. Anything else is no preview.
const mockBaseAuth = jest.fn();
jest.mock("next-auth", () => ({
  __esModule: true,
  default: jest.fn(() => ({ handlers: {}, auth: mockBaseAuth, signIn: jest.fn(), signOut: jest.fn() })),
}));
jest.mock("next-auth/providers/credentials", () => ({ __esModule: true, default: jest.fn((c) => c) }));

const userFindUnique = jest.fn();
const agencyFindUnique = jest.fn();
const prismaMock = { user: { findUnique: userFindUnique }, agency: { findUnique: agencyFindUnique } };
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: prismaMock, prisma: prismaMock }));
jest.mock("@/actions/client-auth", () => ({ verifyClientCode: jest.fn() }));

const cookieGet = jest.fn();
jest.mock("next/headers", () => ({ cookies: jest.fn(async () => ({ get: cookieGet })) }));

import { agencyAuth, portalAuth } from "@/lib/auth";
import { PREVIEW_COOKIE, signPreviewToken } from "@/lib/agencies/preview-token";

const session = (id: string, role: string) => ({ user: { id, email: `${id}@b.test`, role }, expires: "2099-01-01" });

function withCookie(value: string | null) {
  cookieGet.mockImplementation((name: string) => (name === PREVIEW_COOKIE && value ? { name, value } : undefined));
}

beforeEach(() => {
  jest.clearAllMocks();
  process.env.AUTH_SECRET = "test-secret";
  agencyFindUnique.mockResolvedValue({ id: "agA" });
});

describe("preview", () => {
  it("an active ADMIN with a valid cookie signed for them previews that agency as its OWNER", async () => {
    mockBaseAuth.mockResolvedValue(session("admin1", "ADMIN"));
    userFindUnique.mockResolvedValue({ id: "admin1", role: "ADMIN", isActive: true });
    withCookie(signPreviewToken({ agencyId: "agA", adminUserId: "admin1" }));
    await expect(portalAuth()).resolves.toEqual({ agencyId: "agA", agencyRole: "OWNER", preview: true, actorUserId: "admin1" });
  });

  it("agencyAuth() itself never returns a preview", async () => {
    mockBaseAuth.mockResolvedValue(session("admin1", "ADMIN"));
    userFindUnique.mockResolvedValue({ id: "admin1", role: "ADMIN", isActive: true });
    withCookie(signPreviewToken({ agencyId: "agA", adminUserId: "admin1" }));
    await expect(agencyAuth()).resolves.toBeNull();
  });

  it.each(["MANAGER", "MEMBER", "CLIENT"])("a %s session with a valid-looking cookie gets no preview", async (role) => {
    mockBaseAuth.mockResolvedValue(session("u1", role));
    userFindUnique.mockResolvedValue({ id: "u1", role, isActive: true });
    withCookie(signPreviewToken({ agencyId: "agA", adminUserId: "u1" }));
    await expect(portalAuth()).resolves.toBeNull();
  });

  it("a session whose JWT says ADMIN but whose database role is not gets no preview", async () => {
    mockBaseAuth.mockResolvedValue(session("admin1", "ADMIN"));
    userFindUnique.mockResolvedValue({ id: "admin1", role: "MANAGER", isActive: true });
    withCookie(signPreviewToken({ agencyId: "agA", adminUserId: "admin1" }));
    await expect(portalAuth()).resolves.toBeNull();
  });

  it("a deactivated ADMIN gets no preview", async () => {
    mockBaseAuth.mockResolvedValue(session("admin1", "ADMIN"));
    userFindUnique.mockResolvedValue({ id: "admin1", role: "ADMIN", isActive: false });
    withCookie(signPreviewToken({ agencyId: "agA", adminUserId: "admin1" }));
    await expect(portalAuth()).resolves.toBeNull();
  });

  it("signed out with a valid cookie gets no preview", async () => {
    mockBaseAuth.mockResolvedValue(null);
    withCookie(signPreviewToken({ agencyId: "agA", adminUserId: "admin1" }));
    await expect(portalAuth()).resolves.toBeNull();
  });

  it("no cookie, no preview", async () => {
    mockBaseAuth.mockResolvedValue(session("admin1", "ADMIN"));
    userFindUnique.mockResolvedValue({ id: "admin1", role: "ADMIN", isActive: true });
    withCookie(null);
    await expect(portalAuth()).resolves.toBeNull();
  });

  it("a tampered cookie (agency swapped) gives no preview", async () => {
    mockBaseAuth.mockResolvedValue(session("admin1", "ADMIN"));
    userFindUnique.mockResolvedValue({ id: "admin1", role: "ADMIN", isActive: true });
    const t = signPreviewToken({ agencyId: "agA", adminUserId: "admin1" })!;
    const forged = Buffer.from(JSON.stringify({ a: "agB", u: "admin1", exp: Date.now() + 60_000 })).toString("base64url");
    withCookie(`${forged}.${t.split(".")[1]}`);
    await expect(portalAuth()).resolves.toBeNull();
  });

  it("an expired cookie gives no preview", async () => {
    mockBaseAuth.mockResolvedValue(session("admin1", "ADMIN"));
    userFindUnique.mockResolvedValue({ id: "admin1", role: "ADMIN", isActive: true });
    withCookie(signPreviewToken({ agencyId: "agA", adminUserId: "admin1" }, Date.now() - 61 * 60 * 1000));
    await expect(portalAuth()).resolves.toBeNull();
  });

  it("one admin's cookie used by another admin's session gives no preview", async () => {
    mockBaseAuth.mockResolvedValue(session("admin2", "ADMIN"));
    userFindUnique.mockResolvedValue({ id: "admin2", role: "ADMIN", isActive: true });
    withCookie(signPreviewToken({ agencyId: "agA", adminUserId: "admin1" }));
    await expect(portalAuth()).resolves.toBeNull();
  });

  it("a cookie for a deleted agency gives no preview", async () => {
    mockBaseAuth.mockResolvedValue(session("admin1", "ADMIN"));
    userFindUnique.mockResolvedValue({ id: "admin1", role: "ADMIN", isActive: true });
    agencyFindUnique.mockResolvedValue(null);
    withCookie(signPreviewToken({ agencyId: "gone", adminUserId: "admin1" }));
    await expect(portalAuth()).resolves.toBeNull();
  });
});

describe("real AGENCY users are unchanged", () => {
  it("get their own agency and role, not a preview, even with someone's preview cookie in the jar", async () => {
    mockBaseAuth.mockResolvedValue(session("staff1", "AGENCY"));
    userFindUnique.mockResolvedValue({ id: "staff1", role: "AGENCY", isActive: true, agencyId: "agB", agencyRole: "STAFF" });
    withCookie(signPreviewToken({ agencyId: "agA", adminUserId: "staff1" }));
    await expect(portalAuth()).resolves.toEqual({ userId: "staff1", agencyId: "agB", agencyRole: "STAFF", preview: false });
    await expect(agencyAuth()).resolves.toEqual({ userId: "staff1", agencyId: "agB", agencyRole: "STAFF" });
  });

  it("a deactivated agency user gets nothing", async () => {
    mockBaseAuth.mockResolvedValue(session("staff1", "AGENCY"));
    userFindUnique.mockResolvedValue({ id: "staff1", role: "AGENCY", isActive: false, agencyId: "agB", agencyRole: "STAFF" });
    withCookie(null);
    await expect(portalAuth()).resolves.toBeNull();
  });
});
