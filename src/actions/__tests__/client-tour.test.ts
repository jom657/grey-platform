import {
  getClientTourState,
  markClientTourSeen,
} from "@/actions/client-tour";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";

jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn(), update: jest.fn() },
    project: { findMany: jest.fn() },
    task: { count: jest.fn() },
  },
}));

const mockAuth = auth as jest.Mock;
const mockUserFind = prisma.user.findUnique as jest.Mock;
const mockUserUpdate = prisma.user.update as jest.Mock;
const mockProjectFind = prisma.project.findMany as jest.Mock;
const mockTaskCount = prisma.task.count as jest.Mock;

beforeEach(() => jest.clearAllMocks());

// ── getClientTourState ──────────────────────────────────────────────
test("no session → inert state", async () => {
  mockAuth.mockResolvedValue(null);
  await expect(getClientTourState()).resolves.toEqual({
    shouldAutoStart: false,
    seenAt: null,
    primaryProjectId: null,
  });
});

test("non-client role → inert state", async () => {
  mockAuth.mockResolvedValue({ user: { id: "u1" } });
  mockUserFind.mockResolvedValue({ role: "ADMIN", clientTourSeenAt: null });
  await expect(getClientTourState()).resolves.toEqual({
    shouldAutoStart: false,
    seenAt: null,
    primaryProjectId: null,
  });
});

test("new client, empty boards → auto-start, primary prefers ONBOARDING", async () => {
  mockAuth.mockResolvedValue({ user: { id: "u1" } });
  mockUserFind.mockResolvedValue({ role: "CLIENT", clientTourSeenAt: null });
  mockProjectFind.mockResolvedValue([
    { id: "p-active", status: "IN_PROGRESS" },
    { id: "p-onb", status: "ONBOARDING" },
  ]);
  mockTaskCount.mockResolvedValue(0);
  const r = await getClientTourState();
  expect(r.shouldAutoStart).toBe(true);
  expect(r.primaryProjectId).toBe("p-onb");
});

test("client with task cards → no auto-start", async () => {
  mockAuth.mockResolvedValue({ user: { id: "u1" } });
  mockUserFind.mockResolvedValue({ role: "CLIENT", clientTourSeenAt: null });
  mockProjectFind.mockResolvedValue([{ id: "p1", status: "IN_PROGRESS" }]);
  mockTaskCount.mockResolvedValue(4);
  const r = await getClientTourState();
  expect(r.shouldAutoStart).toBe(false);
  expect(r.primaryProjectId).toBe("p1");
});

test("already-seen client → no auto-start, seenAt returned", async () => {
  const when = new Date("2026-06-01T00:00:00.000Z");
  mockAuth.mockResolvedValue({ user: { id: "u1" } });
  mockUserFind.mockResolvedValue({ role: "CLIENT", clientTourSeenAt: when });
  mockProjectFind.mockResolvedValue([{ id: "p1", status: "IN_PROGRESS" }]);
  mockTaskCount.mockResolvedValue(0);
  const r = await getClientTourState();
  expect(r.shouldAutoStart).toBe(false);
  expect(r.seenAt).toBe(when.toISOString());
});

test("client with no projects → auto-start when never seen, null primary", async () => {
  mockAuth.mockResolvedValue({ user: { id: "u1" } });
  mockUserFind.mockResolvedValue({ role: "CLIENT", clientTourSeenAt: null });
  mockProjectFind.mockResolvedValue([]);
  const r = await getClientTourState();
  expect(r).toEqual({
    shouldAutoStart: true,
    seenAt: null,
    primaryProjectId: null,
  });
});

// ── markClientTourSeen ──────────────────────────────────────────────
test("sets clientTourSeenAt for a never-seen client", async () => {
  mockAuth.mockResolvedValue({ user: { id: "u1" } });
  mockUserFind.mockResolvedValue({ role: "CLIENT", clientTourSeenAt: null });
  await markClientTourSeen();
  expect(mockUserUpdate).toHaveBeenCalledWith({
    where: { id: "u1" },
    data: { clientTourSeenAt: expect.any(Date) },
  });
});

test("no-op when already seen", async () => {
  mockAuth.mockResolvedValue({ user: { id: "u1" } });
  mockUserFind.mockResolvedValue({
    role: "CLIENT",
    clientTourSeenAt: new Date(),
  });
  await markClientTourSeen();
  expect(mockUserUpdate).not.toHaveBeenCalled();
});

test("no-op for non-client", async () => {
  mockAuth.mockResolvedValue({ user: { id: "u1" } });
  mockUserFind.mockResolvedValue({ role: "MEMBER", clientTourSeenAt: null });
  await markClientTourSeen();
  expect(mockUserUpdate).not.toHaveBeenCalled();
});
