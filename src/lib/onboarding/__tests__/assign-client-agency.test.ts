/**
 * @jest-environment node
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
import { assignClientToProject, ClientAssignValidationError } from "../assign-client";

const projectFind = prisma.project.findUnique as jest.Mock;
const userCreate = prisma.user.create as jest.Mock;

beforeEach(() => jest.clearAllMocks());

it("refuses a white-label project with 409 and creates no user", async () => {
  projectFind.mockResolvedValue({
    id: "p1",
    name: "Example",
    clientAccount: { agency: { kind: "WHITE_LABEL" } },
  });
  const err = await assignClientToProject({ projectId: "p1", clientEmail: "c@x.com" }).catch((e) => e);
  expect(err).toBeInstanceOf(ClientAssignValidationError);
  expect(err.statusCode).toBe(409);
  expect(userCreate).not.toHaveBeenCalled();
  expect(prisma.project.update).not.toHaveBeenCalled();
});
