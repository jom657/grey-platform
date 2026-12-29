/**
 * @jest-environment node
 */
const m = {
  taskFind: jest.fn(),
  commentCreate: jest.fn(),
  userFindMany: jest.fn(),
  notifCreate: jest.fn(),
  queue: jest.fn(),
};
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    task: { findUnique: (...a: unknown[]) => m.taskFind(...a) },
    comment: { create: (...a: unknown[]) => m.commentCreate(...a) },
    user: { findMany: (...a: unknown[]) => m.userFindMany(...a), findUnique: jest.fn() },
    notification: { create: (...a: unknown[]) => m.notifCreate(...a) },
  },
}));
jest.mock("@/lib/auth", () => ({ auth: jest.fn(async () => ({ user: { id: "client1", role: "CLIENT" } })) }));
jest.mock("@/lib/activity", () => ({ logActivity: jest.fn(), ActivityTypes: {} }));
jest.mock("@/lib/notifications/email-queue", () => ({
  queueEmail: jest.fn(),
  queueEmailWithRoleCheck: (...a: unknown[]) => m.queue(...a),
}));
jest.mock("../notifications", () => ({
  createMentionNotifications: jest.fn(),
  createRoleFilteredMentionNotifications: jest.fn(),
}));
jest.mock("@/lib/notification-permissions", () => ({
  filterRecipientsByRole: jest.fn(async () => []),
  isContentClientSafe: jest.fn(() => true),
}));

import { createComment } from "../comments";

describe("client ticket reply on an agency-owned project", () => {
  it("notifies team members but not the AGENCY owner", async () => {
    m.taskFind
      .mockResolvedValueOnce({ projectId: "p", subprojectId: "s", title: "T", assignees: [], creatorId: "client1" })
      .mockResolvedValueOnce({
        creatorId: "client1",
        title: "T",
        subproject: { isClientRequests: true },
        project: { ownerId: "agencyOwner", members: [{ id: "team1" }], clientUsers: [{ id: "client1" }] },
      });
    m.commentCreate.mockResolvedValue({ id: "c", author: { id: "client1", name: "C", email: "c@x.test", image: null } });
    m.userFindMany.mockImplementation(async ({ where }: { where: { id: { in: string[] }; role?: string } }) =>
      where.id.in.filter((i) => i === "agencyOwner").map((id) => ({ id })),
    );
    await createComment("t1", "hello");
    const ids = m.notifCreate.mock.calls.map((c) => c[0].data.userId);
    expect(ids).toEqual(["team1"]);
    expect(m.queue.mock.calls.map((c) => c[0])).toEqual(["team1"]);
  });
});
