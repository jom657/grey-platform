/**
 * @jest-environment node
 *
 * Task E2: Send Client Update, task emails and addProjectClient no longer refuse
 * a white-label project; each sends in the project's agency's name (sendEmail
 * then applies the sender, the 7-day notice and safe mode; see
 * src/lib/__tests__/email-guard.test.ts for those, run end to end).
 */
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/auth", () => ({ auth: jest.fn(async () => ({ user: { id: "u1" } })) }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn(async () => ({ role: "ADMIN", id: "c", isActive: true })) },
    project: { update: jest.fn(), findUnique: jest.fn(), count: jest.fn(async () => 1) },
  },
}));
jest.mock("@/lib/agents/auth", () => ({
  requireProjectMembership: jest.fn(),
  requireAdminOrManager: jest.fn(),
}));
jest.mock("@/lib/onboarding/client-invite-email", () => ({ sendClientWelcomeEmail: jest.fn(async () => ({ success: true })) }));

import prisma from "@/lib/prisma";
import { addProjectClient } from "@/actions/projects";
import { sendClientWelcomeEmail } from "@/lib/onboarding/client-invite-email";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;

beforeEach(() => jest.clearAllMocks());

it("addProjectClient links a white-label agency's client and welcomes them in that project's agency's name", async () => {
  db.user.findUnique
    .mockResolvedValueOnce({ role: "ADMIN" })
    .mockResolvedValueOnce({ id: "c", role: "CLIENT", isActive: true })
    .mockResolvedValueOnce({ email: "owner@bravo-client.test", name: "Owner" });
  db.project.findUnique.mockResolvedValue({ name: "Bravo Client Co" });
  expect(await addProjectClient("E2_project_bravo", "c")).toEqual({ success: true });
  expect(db.project.update).toHaveBeenCalledWith({ where: { id: "E2_project_bravo" }, data: { clientUsers: { connect: { id: "c" } } } });
  expect(sendClientWelcomeEmail).toHaveBeenCalledWith({
    email: "owner@bravo-client.test",
    name: "Owner",
    projectNames: ["Bravo Client Co"],
    // A team member linked them: "requested" mail, not held by the 7-day notice.
    context: { projectId: "E2_project_bravo", kind: "requested" },
  });
});
