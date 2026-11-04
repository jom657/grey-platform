jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { user: { findUnique: jest.fn() } } }));

import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { signedInTeamUser } from "../redirect";

const as = (role: string | null) => {
  (auth as jest.Mock).mockResolvedValue({ user: { id: "u1" } });
  (prisma.user.findUnique as jest.Mock).mockResolvedValue(role ? { role } : null);
};

test.each([
  ["ADMIN", true],
  ["MANAGER", true],
  ["MEMBER", true],
  ["CLIENT", false],
  [null, false],
])("%s can connect accounts: %s", async (role, ok) => {
  as(role);
  expect(await signedInTeamUser()).toEqual({ id: "u1", isTeam: ok });
});

test("signed out is null", async () => {
  (auth as jest.Mock).mockResolvedValue(null);
  expect(await signedInTeamUser()).toBeNull();
});
