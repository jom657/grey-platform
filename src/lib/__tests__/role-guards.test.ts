jest.mock("@/lib/auth", () => ({
  auth: jest.fn(),
}));

jest.mock("@/lib/prisma", () => {
  const userFindUnique = jest.fn();
  const projectFindFirst = jest.fn();
  const taskFindUnique = jest.fn();
  const commentCount = jest.fn();
  return {
    __esModule: true,
    default: {
      user: { findUnique: userFindUnique },
      project: { findFirst: projectFindFirst },
      task: { findUnique: taskFindUnique },
      comment: { count: commentCount },
    },
    __mocks: { userFindUnique, projectFindFirst, taskFindUnique, commentCount },
  };
});

import { requireClientTicketAccess, canModifyClientTicket } from "../role-guards";

const auth = jest.requireMock("@/lib/auth").auth as jest.Mock;
const prismaMocks = (jest.requireMock("@/lib/prisma") as {
  __mocks: {
    userFindUnique: jest.Mock;
    projectFindFirst: jest.Mock;
    taskFindUnique: jest.Mock;
    commentCount: jest.Mock;
  };
}).__mocks;

beforeEach(() => {
  jest.clearAllMocks();
});

describe("requireClientTicketAccess", () => {
  it("returns kind=client for a CLIENT user linked to the project", async () => {
    auth.mockResolvedValue({ user: { id: "u1" } });
    prismaMocks.userFindUnique.mockResolvedValue({ role: "CLIENT" });
    prismaMocks.projectFindFirst.mockResolvedValue({ id: "p1" });

    const result = await requireClientTicketAccess("p1");

    expect(result).toEqual({ kind: "client", userId: "u1" });
  });

  it("returns kind=team for an ADMIN", async () => {
    auth.mockResolvedValue({ user: { id: "u2" } });
    prismaMocks.userFindUnique.mockResolvedValue({ role: "ADMIN" });

    const result = await requireClientTicketAccess("p1");

    expect(result).toEqual({ kind: "team", userId: "u2", role: "ADMIN" });
  });

  it("returns kind=team for a MEMBER who is in the project", async () => {
    auth.mockResolvedValue({ user: { id: "u3" } });
    prismaMocks.userFindUnique.mockResolvedValue({ role: "MEMBER" });
    prismaMocks.projectFindFirst.mockResolvedValue({ id: "p1" });

    const result = await requireClientTicketAccess("p1");

    expect(result).toEqual({ kind: "team", userId: "u3", role: "MEMBER" });
  });

  it("throws when the CLIENT is not linked to the project", async () => {
    auth.mockResolvedValue({ user: { id: "u1" } });
    prismaMocks.userFindUnique.mockResolvedValue({ role: "CLIENT" });
    prismaMocks.projectFindFirst.mockResolvedValue(null);

    await expect(requireClientTicketAccess("p1")).rejects.toThrow("Forbidden");
  });

  it("throws when no session", async () => {
    auth.mockResolvedValue(null);

    await expect(requireClientTicketAccess("p1")).rejects.toThrow("Unauthorized");
  });
});

describe("canModifyClientTicket", () => {
  it("returns true when the task is a ticket, user is creator, and no team comments exist", async () => {
    prismaMocks.taskFindUnique.mockResolvedValue({
      creatorId: "u1",
      subproject: { isClientRequests: true },
    });
    prismaMocks.commentCount.mockResolvedValue(0);

    expect(await canModifyClientTicket("t1", "u1")).toBe(true);
  });

  it("returns false when the task is not in the tickets subproject", async () => {
    prismaMocks.taskFindUnique.mockResolvedValue({
      creatorId: "u1",
      subproject: { isClientRequests: false },
    });
    prismaMocks.commentCount.mockResolvedValue(0);

    expect(await canModifyClientTicket("t1", "u1")).toBe(false);
  });

  it("returns false when the user is not the creator", async () => {
    prismaMocks.taskFindUnique.mockResolvedValue({
      creatorId: "u2",
      subproject: { isClientRequests: true },
    });
    prismaMocks.commentCount.mockResolvedValue(0);

    expect(await canModifyClientTicket("t1", "u1")).toBe(false);
  });

  it("returns false once a team comment exists", async () => {
    prismaMocks.taskFindUnique.mockResolvedValue({
      creatorId: "u1",
      subproject: { isClientRequests: true },
    });
    prismaMocks.commentCount.mockResolvedValue(1);

    expect(await canModifyClientTicket("t1", "u1")).toBe(false);
  });

  it("returns false when the task does not exist", async () => {
    prismaMocks.taskFindUnique.mockResolvedValue(null);

    expect(await canModifyClientTicket("missing", "u1")).toBe(false);
  });
});
