import { requireApprovalAccess } from "@/lib/approvals/access";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";

jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn() },
    project: { findFirst: jest.fn() },
  },
}));

const mockAuth = auth as jest.Mock;
const mockUserFind = prisma.user.findUnique as jest.Mock;
const mockProjectFind = prisma.project.findFirst as jest.Mock;

beforeEach(() => jest.clearAllMocks());

test("throws Unauthorized with no session", async () => {
  mockAuth.mockResolvedValue(null);
  await expect(requireApprovalAccess("p1")).rejects.toThrow("Unauthorized");
});

test("CLIENT linked to project returns client access", async () => {
  mockAuth.mockResolvedValue({ user: { id: "u1" } });
  mockUserFind.mockResolvedValue({ role: "CLIENT" });
  mockProjectFind.mockResolvedValue({ id: "p1" });
  await expect(requireApprovalAccess("p1")).resolves.toEqual({ kind: "client", userId: "u1" });
});

test("CLIENT not linked is Forbidden", async () => {
  mockAuth.mockResolvedValue({ user: { id: "u1" } });
  mockUserFind.mockResolvedValue({ role: "CLIENT" });
  mockProjectFind.mockResolvedValue(null);
  await expect(requireApprovalAccess("p1")).rejects.toThrow("Forbidden");
});

test("ADMIN returns team access without membership check", async () => {
  mockAuth.mockResolvedValue({ user: { id: "u1" } });
  mockUserFind.mockResolvedValue({ role: "ADMIN" });
  await expect(requireApprovalAccess("p1")).resolves.toEqual({ kind: "team", userId: "u1", role: "ADMIN" });
});

test("MEMBER on project returns team access", async () => {
  mockAuth.mockResolvedValue({ user: { id: "u2" } });
  mockUserFind.mockResolvedValue({ role: "MEMBER" });
  mockProjectFind.mockResolvedValue({ id: "p1" });
  await expect(requireApprovalAccess("p1")).resolves.toEqual({ kind: "team", userId: "u2", role: "MEMBER" });
});

test("MEMBER not on project is Forbidden", async () => {
  mockAuth.mockResolvedValue({ user: { id: "u2" } });
  mockUserFind.mockResolvedValue({ role: "MEMBER" });
  mockProjectFind.mockResolvedValue(null);
  await expect(requireApprovalAccess("p1")).rejects.toThrow("Forbidden");
});
