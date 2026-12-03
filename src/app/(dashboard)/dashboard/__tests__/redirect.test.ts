/**
 * @jest-environment node
 */
const redirectMock = jest.fn((to: string) => {
  throw new Error(`REDIRECT:${to}`);
});
jest.mock("next/navigation", () => ({ redirect: (to: string) => redirectMock(to) }));
jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { user: { findUnique: jest.fn() } } }));

import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { teamHomeRedirect } from "../redirect";

const user = (prisma as unknown as { user: { findUnique: jest.Mock } }).user.findUnique;

beforeEach(() => {
  jest.clearAllMocks();
  (auth as jest.Mock).mockResolvedValue({ user: { id: "u1" } });
});

describe("/dashboard team redirect", () => {
  it.each(["ADMIN", "MANAGER", "MEMBER"])("sends %s to /health", async (role) => {
    user.mockResolvedValue({ role });
    await expect(teamHomeRedirect()).rejects.toThrow("REDIRECT:/health");
  });

  it("leaves CLIENT on the dashboard", async () => {
    user.mockResolvedValue({ role: "CLIENT" });
    await expect(teamHomeRedirect()).resolves.toBeUndefined();
    expect(redirectMock).not.toHaveBeenCalled();
  });
});
