/**
 * @jest-environment node
 */
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/auth", () => ({ auth: jest.fn(async () => ({ user: { id: "u1" } })) }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn(async () => ({ role: "ADMIN", id: "c", isActive: true })) },
    project: { update: jest.fn(), findUnique: jest.fn() },
    task: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/agents/auth", () => ({
  requireProjectMembership: jest.fn(async () => ({
    userId: "u1",
    client: { id: "cl", name: "Acme", contactEmail: "client@x.com", ccEmails: [] },
  })),
  requireAdminOrManager: jest.fn(),
}));
jest.mock("@/lib/email", () => ({ sendEmail: jest.fn(), getAppUrl: () => "https://x" }));
jest.mock("@/lib/whatsapp/group-policy", () => ({ whiteLabelAgencyId: jest.fn(async () => "a1") }));

import prisma from "@/lib/prisma";
import { sendClientUpdate } from "@/actions/agents/project-invocation";
import { addProjectClient } from "@/actions/projects";
import { sendTaskEmail } from "@/actions/task-emails";
import { sendEmail } from "@/lib/email";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;

beforeEach(() => jest.clearAllMocks());

it("sendClientUpdate refuses a white-label project before sending", async () => {
  await expect(
    sendClientUpdate({ projectId: "p1", subject: "s", bodyMarkdown: "b", taskBreakdown: [] } as never),
  ).rejects.toThrow("White label client");
  expect(sendEmail).not.toHaveBeenCalled();
});

it("sendTaskEmail refuses a white-label project before sending", async () => {
  db.task.findUnique.mockResolvedValue({ column: { project: { id: "p1" } }, attachments: [] });
  await expect(sendTaskEmail({ taskId: "t1", subject: "s", bodyMarkdown: "b" } as never)).rejects.toThrow(
    "White label client",
  );
  expect(sendEmail).not.toHaveBeenCalled();
});

it("addProjectClient refuses a white-label project and links nobody", async () => {
  db.user.findUnique
    .mockResolvedValueOnce({ role: "ADMIN" })
    .mockResolvedValueOnce({ id: "c", role: "CLIENT", isActive: true });
  expect(await addProjectClient("p1", "c")).toEqual({ error: "White label clients don't get portal access" });
  expect(db.project.update).not.toHaveBeenCalled();
});
