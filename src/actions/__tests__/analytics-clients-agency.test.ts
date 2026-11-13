/**
 * @jest-environment node
 */
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/agents/auth", () => ({ requireAdminOrManager: jest.fn(async () => ({ userId: "u", role: "ADMIN" })) }));
jest.mock("@/lib/magnet/db", () => ({ isMagnetConfigured: () => true, magnetQuery: jest.fn(async () => []) }));
jest.mock("@/lib/magnet/clients-admin", () => ({
  updateMagnetClient: jest.fn(async () => ({ id: 5 })),
  createMagnetClient: jest.fn(),
  listAllClients: jest.fn(),
  getMagnetClient: jest.fn(),
  linkMagnetClientToProject: jest.fn(),
}));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findUnique: jest.fn() },
    project: { findMany: jest.fn(async () => []) },
  },
}));

import prisma from "@/lib/prisma";
import { updateMagnetClient } from "@/lib/magnet/clients-admin";
import { updateClient } from "@/actions/analytics-clients";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;

beforeEach(() => jest.clearAllMocks());

it("refuses to put platform ids on a white-label client's analytics row", async () => {
  db.clientAccount.findUnique.mockResolvedValue({ agency: { kind: "WHITE_LABEL" } });
  await expect(updateClient(5, { gbp_location_ids: "9" })).rejects.toThrow(/white label/i);
  expect(updateMagnetClient).not.toHaveBeenCalled();
});

it("still lets other fields of a white-label client's row be edited", async () => {
  db.clientAccount.findUnique.mockResolvedValue({ agency: { kind: "WHITE_LABEL" } });
  await updateClient(5, { website: "https://x.com" });
  expect(updateMagnetClient).toHaveBeenCalled();
});

it("edits a house client's ids as before", async () => {
  db.clientAccount.findUnique.mockResolvedValue({ agency: { kind: "HOUSE" } });
  await updateClient(5, { gbp_location_ids: "9" });
  expect(updateMagnetClient).toHaveBeenCalledWith(5, expect.objectContaining({ gbp_location_ids: "9" }));
});
