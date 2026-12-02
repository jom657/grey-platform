/**
 * @jest-environment node
 */
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/auth", () => ({ auth: jest.fn(async () => ({ user: { id: "u1", role: "MEMBER" } })) }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    $queryRaw: jest.fn(async () => []),
    task: { findMany: jest.fn(async () => []) },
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

const raw = prisma.$queryRaw as unknown as jest.Mock;
const scope = getAgencyScope as jest.Mock;
// The raw statement's bound values (agency id is one of them when scoped).
const boundValues = () => (raw.mock.calls[0] as unknown[]).slice(1);
const sqlText = () => (raw.mock.calls[0][0] as TemplateStringsArray).join("?");

beforeEach(() => jest.clearAllMocks());

it("does not filter by agency on All agencies", async () => {
  scope.mockResolvedValue(null);
  await getMyTasks();
  expect(JSON.stringify(boundValues())).not.toContain("agencyId");
  expect(raw).toHaveBeenCalledTimes(2); // the page and the total
});

it("filters by that agency on a white-label agency", async () => {
  scope.mockResolvedValue("a1");
  await getMyTasks();
  expect(JSON.stringify(boundValues())).toContain("a1");
  expect(sqlText()).toBeDefined();
  expect(JSON.stringify(boundValues())).toContain('p.\\"agencyId\\" = ');
});

it("keeps internal projects on Magnet", async () => {
  scope.mockResolvedValue(HOUSE_AGENCY_ID);
  await getMyTasks();
  expect(JSON.stringify(boundValues())).toContain(HOUSE_AGENCY_ID);
  expect(sqlText()).toContain("FROM visible v");
});
