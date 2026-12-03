/**
 * @jest-environment node
 *
 * Task E2: every agency's client gets portal access (the old white-label 409
 * is gone); the welcome goes out in its agency's name elsewhere.
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    project: { findUnique: jest.fn(), update: jest.fn() },
    user: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
  },
}));
jest.mock("@/lib/onboarding/services", () => ({
  normalizeClientEmail: (e: string) => e.trim().toLowerCase(),
  buildClientDedupKey: () => "key",
}));

import prisma from "@/lib/prisma";
import { assignClientToProject } from "../assign-client";

const projectFind = prisma.project.findUnique as jest.Mock;
const userCreate = prisma.user.create as jest.Mock;

beforeEach(() => jest.clearAllMocks());

it("gives a white-label agency's client portal access like any agency's", async () => {
  // First lookup: the project; second: the dedup-key owner (none).
  projectFind.mockResolvedValueOnce({ id: "E2_project_bravo", name: "Example" }).mockResolvedValueOnce(null);
  (prisma.user.findUnique as jest.Mock).mockResolvedValue(null);
  userCreate.mockResolvedValue({ id: "E2_client_user" });
  const r = await assignClientToProject({ projectId: "E2_project_bravo", clientEmail: "C@x.com" });
  expect(r).toMatchObject({ clientUserId: "E2_client_user" });
  expect(userCreate.mock.calls[0][0].data).toMatchObject({ email: "c@x.com", role: "CLIENT" });
  expect(prisma.project.update).toHaveBeenCalled();
});
