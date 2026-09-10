import { resolveProjectForLsaCustomer } from "@/lib/lsa/notify-resolve";
import { magnetQuery } from "@/lib/magnet/db";
import prisma from "@/lib/prisma";

jest.mock("@/lib/magnet/db", () => ({
  magnetQuery: jest.fn(),
  isMagnetConfigured: () => true,
}));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { project: { findFirst: jest.fn() } },
}));

const mockMagnet = magnetQuery as jest.Mock;
const mockFindFirst = prisma.project.findFirst as unknown as jest.Mock;

beforeEach(() => jest.clearAllMocks());

it("returns the project id when a magnet client + WA group exist", async () => {
  mockMagnet.mockResolvedValue([{ id: 42 }]);
  mockFindFirst.mockResolvedValue({ id: "proj_1", whatsappGroup: { id: "g1" } });
  await expect(resolveProjectForLsaCustomer("111")).resolves.toBe("proj_1");
  expect(mockFindFirst).toHaveBeenCalledWith(
    expect.objectContaining({ where: { magnetClientId: 42 } })
  );
});

it("returns null when no magnet client matches", async () => {
  mockMagnet.mockResolvedValue([]);
  await expect(resolveProjectForLsaCustomer("999")).resolves.toBeNull();
  expect(mockFindFirst).not.toHaveBeenCalled();
});

it("returns null when the project has no WhatsApp group", async () => {
  mockMagnet.mockResolvedValue([{ id: 42 }]);
  mockFindFirst.mockResolvedValue({ id: "proj_1", whatsappGroup: null });
  await expect(resolveProjectForLsaCustomer("111")).resolves.toBeNull();
});

it("returns null for a blank id without querying", async () => {
  await expect(resolveProjectForLsaCustomer("  ")).resolves.toBeNull();
  expect(mockMagnet).not.toHaveBeenCalled();
});
