/**
 * @jest-environment node
 */
const m = {
  prefFind: jest.fn(),
  prefFindMany: jest.fn(),
  emailFindMany: jest.fn(),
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
    userNotificationPreference: { findUnique: (...a: unknown[]) => m.prefFind(...a), findMany: (...a: unknown[]) => m.prefFindMany(...a) },
    user: { findUnique: (...a: unknown[]) => m.userFind(...a), findMany: (...a: unknown[]) => m.userFindMany(...a) },
    emailQueue: { create: (...a: unknown[]) => m.emailCreate(...a), findFirst: (...a: unknown[]) => m.emailFindFirst(...a), findMany: (...a: unknown[]) => m.emailFindMany(...a) },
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

import { sendEmail } from "@/lib/email";
import { processEmailQueue, queueEmail, queueEmailWithRoleCheck, sendWeeklyDigests } from "@/lib/notifications/email-queue";
import { createMentionNotifications, createRoleFilteredMentionNotifications } from "../notifications";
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

  it.each(["MENTION", "TASK_ASSIGNED"] as const)("queueEmail sends and queues no %s for a switched-off member", async (type) => {
    m.userFind.mockResolvedValue({ id: "off", role: "MEMBER", isActive: false, email: "off@x.test", name: "Off" });
    expect(await queueEmail("off", type, { projectId: "p1" })).toEqual({ success: true, queued: false, sent: false });
    expect(m.emailCreate).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("the weekly summary and the waiting emails leave switched-off members out", async () => {
    m.prefFindMany.mockResolvedValue([]);
    m.emailFindMany.mockResolvedValue([]);
    await sendWeeklyDigests();
    expect(m.prefFindMany.mock.calls[0][0].where.user).toEqual({ isActive: true, role: { not: "AGENCY" } });
    await processEmailQueue();
    expect(m.emailFindMany.mock.calls[0][0].where.user).toEqual({ isActive: true });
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

  it("createReminder refuses an AGENCY session", async () => {
    const r = await createReminder("t1", "CUSTOM" as never, new Date());
    expect(r.success).toBe(false);
    expect(m.reminderCreate).not.toHaveBeenCalled();
  });
});
