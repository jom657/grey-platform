jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));

jest.mock("@/lib/prisma", () => {
  const userFindUnique = jest.fn();
  const projectFindUnique = jest.fn();
  const projectFindFirst = jest.fn();
  const taskCreate = jest.fn();
  const taskFindFirst = jest.fn();
  const taskFindUnique = jest.fn();
  const taskFindMany = jest.fn();
  const taskUpdate = jest.fn();
  const commentCount = jest.fn();
  const notificationCreate = jest.fn();
  return {
    __esModule: true,
    default: {
      user: { findUnique: userFindUnique, findMany: jest.fn().mockResolvedValue([]) },
      project: { findUnique: projectFindUnique, findFirst: projectFindFirst },
      task: {
        create: taskCreate,
        findFirst: taskFindFirst,
        findUnique: taskFindUnique,
        findMany: taskFindMany,
        update: taskUpdate,
      },
      comment: { count: commentCount },
      notification: { create: notificationCreate },
    },
    __mocks: {
      userFindUnique,
      projectFindUnique,
      projectFindFirst,
      taskCreate,
      taskFindFirst,
      taskFindUnique,
      taskFindMany,
      taskUpdate,
      commentCount,
      notificationCreate,
    },
  };
});

jest.mock("@/lib/client-tickets/ensure-subproject", () => ({
  ensureClientRequestsSubproject: jest.fn().mockResolvedValue({
    subprojectId: "sp1",
    newColumnId: "col-new",
  }),
  CLIENT_TICKET_COLUMNS: [],
  CLIENT_TICKET_SUBPROJECT_NAME: "Client Requests",
}));

jest.mock("@/lib/notifications/email-queue", () => ({
  queueEmailWithRoleCheck: jest.fn().mockResolvedValue({ success: true }),
}));

jest.mock("@/lib/activity", () => ({
  logActivity: jest.fn(),
  ActivityTypes: { CLIENT_REQUEST_SUBMITTED: "CLIENT_REQUEST_SUBMITTED" },
}));

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

import { submitClientTicket, editClientTicket } from "../client-tickets";

const auth = jest.requireMock("@/lib/auth").auth as jest.Mock;
const prismaMocks = (jest.requireMock("@/lib/prisma") as {
  __mocks: Record<string, jest.Mock>;
}).__mocks;

beforeEach(() => {
  jest.clearAllMocks();
});

function fd(values: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.append(k, v);
  return f;
}

describe("submitClientTicket — validation", () => {
  beforeEach(() => {
    auth.mockResolvedValue({ user: { id: "client-1" } });
    prismaMocks.userFindUnique.mockResolvedValue({ role: "CLIENT", name: "Acme", email: "a@a.com" });
    prismaMocks.projectFindFirst.mockResolvedValue({ id: "p1" });
    prismaMocks.projectFindUnique.mockResolvedValue({
      id: "p1",
      name: "Acme Project",
      ownerId: "owner-1",
      owner: { id: "owner-1", name: "Owner", email: "o@o.com" },
      members: [{ id: "m1", name: "Mem", email: "m@m.com" }],
    });
    prismaMocks.taskCreate.mockResolvedValue({ id: "t-new", title: "Hello" });
    prismaMocks.taskFindFirst.mockResolvedValue(null);
    prismaMocks.notificationCreate.mockResolvedValue({});
  });

  it("rejects empty title", async () => {
    const result = await submitClientTicket(
      "p1",
      fd({ title: "  ", description: "x", category: "BUG", urgency: "LOW" }),
    );
    expect(result.error).toMatch(/title/i);
    expect(prismaMocks.taskCreate).not.toHaveBeenCalled();
  });

  it("rejects empty description", async () => {
    const result = await submitClientTicket(
      "p1",
      fd({ title: "x", description: "  ", category: "BUG", urgency: "LOW" }),
    );
    expect(result.error).toMatch(/description/i);
  });

  it("rejects invalid category", async () => {
    const result = await submitClientTicket(
      "p1",
      fd({ title: "x", description: "y", category: "NONSENSE", urgency: "LOW" }),
    );
    expect(result.error).toMatch(/category/i);
  });

  it("rejects invalid urgency", async () => {
    const result = await submitClientTicket(
      "p1",
      fd({ title: "x", description: "y", category: "BUG", urgency: "EXTREME" }),
    );
    expect(result.error).toMatch(/urgency/i);
  });

  it("creates the task on valid input", async () => {
    const result = await submitClientTicket(
      "p1",
      fd({ title: "Hello", description: "world", category: "FEATURE", urgency: "MEDIUM" }),
    );
    expect(result.success).toBe(true);
    expect(result.taskId).toBe("t-new");
    expect(prismaMocks.taskCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          title: "Hello",
          description: "world",
          requestCategory: "FEATURE",
          priority: "MEDIUM",
          projectId: "p1",
          subprojectId: "sp1",
          columnId: "col-new",
          creatorId: "client-1",
        }),
      }),
    );
  });

  it("rejects when no session", async () => {
    auth.mockResolvedValue(null);
    const result = await submitClientTicket(
      "p1",
      fd({ title: "x", description: "y", category: "BUG", urgency: "LOW" }),
    );
    expect(result.error).toMatch(/unauth/i);
  });

  it("rejects a CLIENT that is not linked to the project", async () => {
    prismaMocks.projectFindFirst.mockResolvedValue(null);
    const result = await submitClientTicket(
      "p1",
      fd({ title: "x", description: "y", category: "BUG", urgency: "LOW" }),
    );
    expect(result.error).toMatch(/forbidden/i);
  });
});

describe("editClientTicket — access gate", () => {
  beforeEach(() => {
    auth.mockResolvedValue({ user: { id: "client-1" } });
  });

  it("rejects when canModifyClientTicket returns false (team comment exists)", async () => {
    prismaMocks.taskFindUnique.mockResolvedValue({
      creatorId: "client-1",
      projectId: "p1",
      subproject: { isClientRequests: true },
    });
    prismaMocks.commentCount.mockResolvedValue(1);

    const result = await editClientTicket("t1", { description: "updated" });
    expect(result.error).toMatch(/locked|cannot|reply/i);
    expect(prismaMocks.taskUpdate).not.toHaveBeenCalled();
  });

  it("updates description when within the edit window", async () => {
    prismaMocks.taskFindUnique.mockResolvedValue({
      creatorId: "client-1",
      projectId: "p1",
      subproject: { isClientRequests: true },
    });
    prismaMocks.commentCount.mockResolvedValue(0);
    prismaMocks.taskUpdate.mockResolvedValue({ projectId: "p1" });

    const result = await editClientTicket("t1", { description: "updated text" });
    expect(result.success).toBe(true);
    expect(prismaMocks.taskUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "t1" },
        data: expect.objectContaining({ description: "updated text" }),
      }),
    );
  });

  it("does not write a title even within the edit window", async () => {
    prismaMocks.taskFindUnique.mockResolvedValue({
      creatorId: "client-1",
      projectId: "p1",
      subproject: { isClientRequests: true },
    });
    prismaMocks.commentCount.mockResolvedValue(0);
    prismaMocks.taskUpdate.mockResolvedValue({ projectId: "p1" });

    await editClientTicket("t1", { description: "ok" } as never);
    const call = prismaMocks.taskUpdate.mock.calls[0]?.[0];
    expect(call?.data?.title).toBeUndefined();
  });
});
