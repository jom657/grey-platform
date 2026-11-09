/**
 * @jest-environment node
 */
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/auth", () => ({ auth: jest.fn(async () => ({ user: { id: "u1" } })) }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn(async () => ({ role: "MEMBER" })) },
    task: { findMany: jest.fn(async () => []) },
    column: { findMany: jest.fn(async () => []) },
  },
}));
jest.mock("@/lib/agencies/scope", () => ({
  ...jest.requireActual("@/lib/agencies/scope"),
  getAgencyScope: jest.fn(),
}));

import { getMyTasks } from "../tasks";
import { HOUSE_AGENCY_ID } from "@/lib/agencies/constants";
import { getAgencyScope } from "@/lib/agencies/scope";
import prisma from "@/lib/prisma";

const findTasks = prisma.task.findMany as jest.Mock;
const scope = getAgencyScope as jest.Mock;
const projectWhere = () => findTasks.mock.calls[0][0].where.project;

beforeEach(() => jest.clearAllMocks());

it("shows every agency's tasks on All agencies", async () => {
  scope.mockResolvedValue(null);
  await getMyTasks();
  expect(projectWhere()).toEqual({ status: { not: "COMPLETED" } });
});

it("shows only that agency's tasks on a white-label agency", async () => {
  scope.mockResolvedValue("a1");
  await getMyTasks();
  expect(projectWhere()).toEqual({ status: { not: "COMPLETED" }, clientAccount: { agencyId: "a1" } });
});

it("keeps internal projects on Magnet", async () => {
  scope.mockResolvedValue(HOUSE_AGENCY_ID);
  await getMyTasks();
  expect(projectWhere()).toEqual({
    status: { not: "COMPLETED" },
    OR: [{ clientAccount: { agencyId: HOUSE_AGENCY_ID } }, { clientAccountId: null }],
  });
});
