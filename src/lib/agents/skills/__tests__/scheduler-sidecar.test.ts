// Scheduled skills are unattended automations: they run on the Claude Code sidecar.
const executeSkill = jest.fn(async (..._a: unknown[]) => ({ success: true }));
jest.mock("../executor", () => ({ executeSkill: (...a: unknown[]) => executeSkill(...a) }));

const prismaMock = {
  scheduledSkill: {
    findMany: jest.fn(),
    update: jest.fn(async () => ({})),
  },
  skillRun: { create: jest.fn(async () => ({ id: "run1" })) },
};
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: prismaMock }));

import { tickScheduledSkills } from "../scheduler";

it("runs a due scheduled skill through the sidecar", async () => {
  prismaMock.scheduledSkill.findMany.mockResolvedValue([
    { id: "s1", clientId: "c1", skillId: "k1", input: {}, cronExpr: "0 * * * *", skill: { id: "k1", name: "weekly-recap" }, client: { clientAccount: { status: "ACTIVE" } } },
  ]);
  const out = await tickScheduledSkills();
  expect(out).toEqual({ ran: 1, failed: 0 });
  expect(executeSkill).toHaveBeenCalledWith("run1", { forceSystemDefault: true, viaSidecar: true });
});
