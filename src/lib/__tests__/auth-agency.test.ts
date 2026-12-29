// Agency users: invisible to every existing auth() check (Review Focus 1),
// visible only through agencyAuth(), and signed in by emailed code.
const mockBaseAuth = jest.fn();
jest.mock("next-auth", () => ({
  __esModule: true,
  default: jest.fn(() => ({ handlers: {}, auth: mockBaseAuth, signIn: jest.fn(), signOut: jest.fn() })),
}));
jest.mock("next-auth/providers/credentials", () => ({ __esModule: true, default: jest.fn((c) => c) }));

const userFindUnique = jest.fn();
const prismaMock = { user: { findUnique: userFindUnique } };
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: prismaMock, prisma: prismaMock }));

const verifyClientCode = jest.fn();
jest.mock("@/actions/client-auth", () => ({ verifyClientCode }));

import { agencyAuth, auth, authorizeEmailCode } from "@/lib/auth";

beforeEach(() => jest.clearAllMocks());

const session = (role: string) => ({ user: { id: "u1", email: "a@b.test", role }, expires: "2099-01-01" });

describe("auth()", () => {
  it("returns null for an AGENCY session", async () => {
    mockBaseAuth.mockResolvedValue(session("AGENCY"));
    await expect(auth()).resolves.toBeNull();
  });

  it("returns the session of an active team member", async () => {
    const s = session("MEMBER");
    mockBaseAuth.mockResolvedValue(s);
    userFindUnique.mockResolvedValue({ role: "MEMBER", isActive: true });
    await expect(auth()).resolves.toEqual(s);
  });

  it("an existing auth()-guarded action treats an agency user as signed out, without reading data", async () => {
    mockBaseAuth.mockResolvedValue(session("AGENCY"));
    const { getMyTasks } = await import("@/actions/tasks");
    await expect(getMyTasks()).resolves.toEqual({ items: [], nextCursor: null, total: 0 });
    expect(userFindUnique).not.toHaveBeenCalled();
  });
});

describe("agencyAuth()", () => {
  it("is null for a team member", async () => {
    mockBaseAuth.mockResolvedValue(session("MEMBER"));
    await expect(agencyAuth()).resolves.toBeNull();
  });

  it("is null for an inactive agency user", async () => {
    mockBaseAuth.mockResolvedValue(session("AGENCY"));
    userFindUnique.mockResolvedValue({ id: "u1", role: "AGENCY", isActive: false, agencyId: "ag1", agencyRole: "OWNER" });
    await expect(agencyAuth()).resolves.toBeNull();
  });

  it("is null for an agency user with no agency", async () => {
    mockBaseAuth.mockResolvedValue(session("AGENCY"));
    userFindUnique.mockResolvedValue({ id: "u1", role: "AGENCY", isActive: true, agencyId: null, agencyRole: "OWNER" });
    await expect(agencyAuth()).resolves.toBeNull();
  });

  it("is null when the database says the user is no longer AGENCY", async () => {
    mockBaseAuth.mockResolvedValue(session("AGENCY"));
    userFindUnique.mockResolvedValue({ id: "u1", role: "MEMBER", isActive: true, agencyId: "ag1", agencyRole: "OWNER" });
    await expect(agencyAuth()).resolves.toBeNull();
  });

  it("returns the agency for an active agency user (re-read from the database)", async () => {
    mockBaseAuth.mockResolvedValue(session("AGENCY"));
    userFindUnique.mockResolvedValue({ id: "u1", role: "AGENCY", isActive: true, agencyId: "ag1", agencyRole: "STAFF" });
    await expect(agencyAuth()).resolves.toEqual({ userId: "u1", agencyId: "ag1", agencyRole: "STAFF" });
    expect(userFindUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "u1" } }));
  });
});

describe("authorizeEmailCode (the email-code provider)", () => {
  it("signs in an active agency user with their agency on the session", async () => {
    verifyClientCode.mockResolvedValue({ success: true });
    userFindUnique.mockResolvedValue({
      id: "u1", email: "owner@acme.test", name: "Owner", image: null, role: "AGENCY", isActive: true, agencyId: "ag1", agencyRole: "OWNER",
    });
    await expect(authorizeEmailCode({ email: "Owner@Acme.test", code: "123456" })).resolves.toEqual({
      id: "u1", email: "owner@acme.test", name: "Owner", image: null, role: "AGENCY", agencyId: "ag1", agencyRole: "OWNER",
    });
  });

  it("refuses an agency user without an agency", async () => {
    verifyClientCode.mockResolvedValue({ success: true });
    userFindUnique.mockResolvedValue({ id: "u1", email: "x@y.test", name: null, image: null, role: "AGENCY", isActive: true, agencyId: null, agencyRole: null });
    await expect(authorizeEmailCode({ email: "x@y.test", code: "123456" })).resolves.toBeNull();
  });

  it("still signs in CLIENT users", async () => {
    verifyClientCode.mockResolvedValue({ success: true });
    userFindUnique.mockResolvedValue({ id: "c1", email: "c@d.test", name: "C", image: null, role: "CLIENT", isActive: true, agencyId: null, agencyRole: null });
    await expect(authorizeEmailCode({ email: "c@d.test", code: "123456" })).resolves.toMatchObject({ id: "c1", role: "CLIENT" });
  });

  it("refuses team roles (they keep the password form for now)", async () => {
    verifyClientCode.mockResolvedValue({ success: true });
    userFindUnique.mockResolvedValue({ id: "m1", email: "m@d.test", name: "M", image: null, role: "ADMIN", isActive: true, agencyId: null, agencyRole: null });
    await expect(authorizeEmailCode({ email: "m@d.test", code: "123456" })).resolves.toBeNull();
  });

  it("refuses a wrong code", async () => {
    verifyClientCode.mockResolvedValue({ error: "Invalid or expired code." });
    await expect(authorizeEmailCode({ email: "c@d.test", code: "000000" })).resolves.toBeNull();
    expect(userFindUnique).not.toHaveBeenCalled();
  });
});
