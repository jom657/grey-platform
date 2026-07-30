jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    serviceGroup: { findMany: jest.fn(), create: jest.fn(), update: jest.fn() },
    offering: { findMany: jest.fn(), create: jest.fn(), update: jest.fn() },
    offeringSection: { deleteMany: jest.fn(), createMany: jest.fn() },
    formSection: { findMany: jest.fn(), create: jest.fn(), update: jest.fn() },
    question: { findMany: jest.fn(), create: jest.fn(), update: jest.fn() },
    $transaction: jest.fn(async (ops: unknown) => ops),
  },
}));
jest.mock("@/lib/agents/auth", () => ({ requireAdminOrManager: jest.fn() }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

import prisma from "@/lib/prisma";
import { createGroup, reorderGroups } from "@/actions/onboarding-builder";

const m = prisma as unknown as {
  serviceGroup: { findMany: jest.Mock; create: jest.Mock; update: jest.Mock };
  $transaction: jest.Mock;
};

beforeEach(() => jest.clearAllMocks());

it("createGroup slugs the label into a unique key", async () => {
  m.serviceGroup.findMany.mockResolvedValue([
    { key: "seo", position: 0 },
    { key: "ads", position: 1 },
  ]);
  m.serviceGroup.create.mockResolvedValue({ id: "g1" });
  const res = await createGroup({ label: "SEO", defaultCadence: "MONTHLY" });
  expect(res.ok).toBe(true);
  expect(m.serviceGroup.create).toHaveBeenCalledWith(
    expect.objectContaining({ data: expect.objectContaining({ key: "seo-2", label: "SEO", position: 2 }) }),
  );
});

it("rejects a blank label", async () => {
  const res = await createGroup({ label: "  ", defaultCadence: "MONTHLY" });
  expect(res.ok).toBe(false);
  expect(m.serviceGroup.create).not.toHaveBeenCalled();
});

it("reorderGroups writes position by index", async () => {
  await reorderGroups(["a", "b", "c"]);
  expect(m.$transaction).toHaveBeenCalled();
  expect(m.serviceGroup.update).toHaveBeenCalledTimes(3);
});
