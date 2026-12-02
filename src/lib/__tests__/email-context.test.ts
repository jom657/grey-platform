/**
 * @jest-environment node
 */
// Task E1: mail to a platform user picks its context from the user, not the address.
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { user: { findUnique: jest.fn() } } }));

import prisma from "@/lib/prisma";
import { emailContextForUser } from "@/lib/email-context";

const find = prisma.user.findUnique as jest.Mock;

beforeEach(() => jest.clearAllMocks());

it("team roles and agency staff get team email", async () => {
  for (const role of ["ADMIN", "MANAGER", "MEMBER", "AGENCY"]) {
    find.mockResolvedValueOnce({ role, clientOf: [] });
    expect(await emailContextForUser("u1", "E1_project_b")).toBe("team");
  }
});

it("a CLIENT user: the project the mail is about", async () => {
  find.mockResolvedValue({ role: "CLIENT", clientOf: [{ id: "E1_project_magnet" }] });
  expect(await emailContextForUser("c1", "E1_project_b")).toEqual({ projectId: "E1_project_b" });
});

it("a CLIENT user with no project named: its first portal project", async () => {
  find.mockResolvedValue({ role: "CLIENT", clientOf: [{ id: "E1_project_magnet" }] });
  expect(await emailContextForUser("c1")).toEqual({ projectId: "E1_project_magnet" });
});

it("a CLIENT user with no project at all: an empty context, which sendEmail refuses", async () => {
  find.mockResolvedValue({ role: "CLIENT", clientOf: [] });
  expect(await emailContextForUser("c1")).toEqual({});
});
