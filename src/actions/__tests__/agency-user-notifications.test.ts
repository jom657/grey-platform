/**
 * @jest-environment node
 */
const m = {
  prefFind: jest.fn(),
  userFind: jest.fn(),
  userFindMany: jest.fn(),
  emailCreate: jest.fn(),
  emailFindFirst: jest.fn(),
  notifCreate: jest.fn(),
  notifCreateMany: jest.fn(),
  taskFind: jest.fn(),
  reminderCreate: jest.fn(),
};
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    userNotificationPreference: { findUnique: (...a: unknown[]) => m.prefFind(...a) },
    user: { findUnique: (...a: unknown[]) => m.userFind(...a), findMany: (...a: unknown[]) => m.userFindMany(...a) },
    emailQueue: { create: (...a: unknown[]) => m.emailCreate(...a), findFirst: (...a: unknown[]) => m.emailFindFirst(...a) },
    notification: { create: (...a: unknown[]) => m.notifCreate(...a), createMany: (...a: unknown[]) => m.notifCreateMany(...a) },
    task: { findUnique: (...a: unknown[]) => m.taskFind(...a) },
    reminder: { create: (...a: unknown[]) => m.reminderCreate(...a) },
  },
}));
jest.mock("@/lib/auth", () => ({ auth: jest.fn(async () => ({ user: { id: "me", role: "AGENCY" } })) }));
jest.mock("@/lib/email", () => ({
  sendEmail: jest.fn(),
  getUnsubscribeUrl: jest.fn(),
  getTaskUrl: jest.fn(),
  getProjectUrl: jest.fn(),
  getAppUrl: jest.fn(),
}));
jest.mock("@/lib/platform/brand", () => ({ getPlatformBrand: jest.fn() }));
jest.mock("@/lib/email-context", () => ({}));
jest.mock("@/lib/email-templates", () => ({}));
jest.mock("@/lib/email-templates/base-layout", () => ({ withEmailBrand: jest.fn() }));

import { queueEmail, queueEmailWithRoleCheck } from "../email";
import { createNotification, createMentionNotifications, createRoleFilteredMentionNotifications, createRoleFilteredNotification } from "../notifications";
import { createReminder } from "../reminders";

const asAgency = (id: string) => ({ id, role: "AGENCY", isActive: true, email: `${id}@x.test`, name: id });

describe("team notifications skip agency users", () => {
  beforeEach(() => {
    Object.values(m).forEach((f) => f.mockReset());
    m.prefFind.mockResolvedValue({ enableEmail: true, emailFrequency: "INSTANT", unsubscribeToken: null });
    m.userFind.mockImplementation(async ({ where }: { where: { id: string } }) =>
      where.id === "agency" ? asAgency("agency") : { id: where.id, role: "MEMBER", isActive: true, email: "t@x.test", name: "Team" },
    );
    m.userFindMany.mockImplementation(async ({ where }: { where: { id: { in: string[] }; role?: string } }) =>
      where.role === "AGENCY" ? where.id.in.filter((i) => i === "agency").map((id) => ({ id })) : where.id.in.map((id) => ({ id, role: "MEMBER" })),
    );
    m.taskFind.mockResolvedValue({ id: "t1", title: "T", projectId: "p1" });
    m.notifCreateMany.mockResolvedValue({ count: 1 });
  });

  it("queueEmail does nothing for an agency user", async () => {
    expect(await queueEmail("agency", "MENTION", { taskId: "t1" })).toEqual({ success: true, queued: false, sent: false });
    expect(m.emailCreate).not.toHaveBeenCalled();
  });

  it("queueEmailWithRoleCheck skips an agency user", async () => {
    expect(await queueEmailWithRoleCheck("agency", "MENTION", "MENTIONED" as never, { taskId: "t1" })).toEqual({ success: true, skipped: true, reason: "agency_user" });
    expect(m.emailCreate).not.toHaveBeenCalled();
  });

  it("createNotification creates nothing for an agency user", async () => {
    expect(await createNotification("agency", "t1", "CUSTOM", "a", "b")).toEqual({ success: true });
    expect(m.notifCreate).not.toHaveBeenCalled();
  });

  it("mention helpers drop agency ids before creating rows", async () => {
    await createMentionNotifications("t1", ["agency", "team"]);
    expect(m.notifCreateMany.mock.calls[0][0].data.map((d: { userId: string }) => d.userId)).toEqual(["team"]);
    m.notifCreateMany.mockClear();
    await createRoleFilteredMentionNotifications("t1", ["agency", "team"]);
    expect(m.notifCreateMany.mock.calls[0][0].data.map((d: { userId: string }) => d.userId)).toEqual(["team"]);
    m.notifCreateMany.mockClear();
    await createRoleFilteredMentionNotifications("t1", ["agency"]);
    expect(m.notifCreateMany).not.toHaveBeenCalled();
  });

  it("createRoleFilteredNotification drops agency ids", async () => {
    await createRoleFilteredNotification("TASK_ASSIGNED" as never, ["agency", "team"], "t1", "CUSTOM" as never, "a", "b");
    expect(m.notifCreateMany).toHaveBeenCalledTimes(1);
    const rows = m.notifCreateMany.mock.calls[0][0].data;
    expect(rows.map((d: { userId: string }) => d.userId)).toEqual(["team"]);
  });

  it("createReminder refuses an AGENCY session", async () => {
    const r = await createReminder("t1", "CUSTOM" as never, new Date());
    expect(r.success).toBe(false);
    expect(m.reminderCreate).not.toHaveBeenCalled();
  });
});
