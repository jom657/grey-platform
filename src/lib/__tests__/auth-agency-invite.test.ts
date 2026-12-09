// Sign-in by invite link: the "agency-invite" provider claims the link once and
// returns the same user shape as the email-code provider for AGENCY users.
jest.mock("next-auth", () => ({
  __esModule: true,
  default: jest.fn(() => ({ handlers: {}, auth: jest.fn(), signIn: jest.fn(), signOut: jest.fn() })),
}));
jest.mock("next-auth/providers/credentials", () => ({ __esModule: true, default: jest.fn((c) => c) }));

const mockPrisma: Record<string, unknown> = {
  agencyInvite: { updateMany: jest.fn(), findUnique: jest.fn() },
  user: { findUnique: jest.fn(), updateMany: jest.fn() },
};
mockPrisma.$transaction = jest.fn(async (fn: (tx: unknown) => unknown) => fn(mockPrisma));
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: mockPrisma, prisma: mockPrisma }));

import NextAuth from "next-auth";
import { authorizeAgencyInvite } from "@/lib/auth";
import { hashSignInToken } from "@/lib/agencies/sign-in-links";

const db = mockPrisma as unknown as Record<string, Record<string, jest.Mock>>;
const AGENCY_USER = {
  id: "u1",
  email: "nia@a.test",
  name: "Nia",
  image: null,
  role: "AGENCY",
  isActive: true,
  agencyId: "A",
  agencyRole: "STAFF",
};

beforeEach(() => {
  db.agencyInvite.updateMany.mockReset();
  db.agencyInvite.findUnique.mockReset().mockResolvedValue({ userId: "u1", agencyId: "A" });
  db.user.updateMany.mockReset().mockResolvedValue({ count: 1 });
  db.user.findUnique.mockReset().mockResolvedValue(AGENCY_USER);
});

describe("agency-invite provider", () => {
  it("is registered with id agency-invite and the exported authorize", () => {
    const config = (NextAuth as unknown as jest.Mock).mock.calls[0][0] as { providers: { id?: string; authorize?: unknown }[] };
    const provider = config.providers.find((p) => p.id === "agency-invite");
    expect(provider?.authorize).toBe(authorizeAgencyInvite);
  });

  it("valid token: returns the agency user and claims by hash", async () => {
    db.agencyInvite.updateMany.mockResolvedValue({ count: 1 });
    await expect(authorizeAgencyInvite({ token: "good-token" })).resolves.toEqual({
      id: "u1",
      email: "nia@a.test",
      name: "Nia",
      image: null,
      role: "AGENCY",
      agencyId: "A",
      agencyRole: "STAFF",
    });
    const where = db.agencyInvite.updateMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ tokenHash: hashSignInToken("good-token"), usedAt: null, cancelledAt: null });
    expect(where.expiresAt.gt).toBeInstanceOf(Date);
  });

  it("used token: null", async () => {
    db.agencyInvite.updateMany.mockResolvedValue({ count: 0 });
    await expect(authorizeAgencyInvite({ token: "used-token" })).resolves.toBeNull();
    expect(db.user.findUnique).not.toHaveBeenCalled();
  });

  it.each([undefined, "", 42, { a: 1 }])("garbage (%p): null without touching the database", async (token) => {
    await expect(authorizeAgencyInvite({ token })).resolves.toBeNull();
    expect(db.agencyInvite.updateMany).not.toHaveBeenCalled();
  });

  it("a user who is not an active agency user of the invite's agency: null", async () => {
    db.agencyInvite.updateMany.mockResolvedValue({ count: 1 });
    db.user.findUnique.mockResolvedValue({ ...AGENCY_USER, agencyId: "B" });
    await expect(authorizeAgencyInvite({ token: "good-token" })).resolves.toBeNull();
  });
});
