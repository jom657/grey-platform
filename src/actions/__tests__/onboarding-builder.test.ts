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
import {
  createGroup,
  reorderGroups,
  createOffering,
  setOfferingForms,
} from "@/actions/onboarding-builder";

const m = prisma as unknown as {
  serviceGroup: { findMany: jest.Mock; create: jest.Mock; update: jest.Mock };
  offering: { findMany: jest.Mock; create: jest.Mock; update: jest.Mock };
  offeringSection: { deleteMany: jest.Mock; createMany: jest.Mock };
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

it("createOffering scopes key uniqueness to the group", async () => {
  m.offering.findMany.mockResolvedValue([{ key: "local-seo", position: 0 }]);
  m.offering.create.mockResolvedValue({ id: "o1" });
  const res = await createOffering({ groupId: "g1", label: "Local SEO" });
  expect(res.ok).toBe(true);
  expect(m.offering.findMany).toHaveBeenCalledWith(
    expect.objectContaining({ where: { groupId: "g1" } }),
  );
  expect(m.offering.create).toHaveBeenCalledWith(
    expect.objectContaining({ data: expect.objectContaining({ key: "local-seo-2", groupId: "g1", position: 1 }) }),
  );
});

it("setOfferingForms replaces links with positioned rows", async () => {
  await setOfferingForms("o1", ["s2", "s1"]);
  expect(m.offeringSection.deleteMany).toHaveBeenCalledWith({ where: { offeringId: "o1" } });
  expect(m.offeringSection.createMany).toHaveBeenCalledWith({
    data: [
      { offeringId: "o1", sectionId: "s2", position: 0 },
      { offeringId: "o1", sectionId: "s1", position: 1 },
    ],
  });
});
