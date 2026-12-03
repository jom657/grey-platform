// Archiving a client ("delete" on the Clients page) never touches the magnet
// database: no new uses of it (it goes away in B0).
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findUnique: jest.fn(), update: jest.fn() },
    project: { updateMany: jest.fn() },
  },
}));
jest.mock("@/lib/agencies/google", () => ({ clearAgencyGoogleCache: jest.fn() }));
jest.mock("@/lib/clients/sync-magnet", () => ({ syncClientAccountToMagnet: jest.fn() }));
jest.mock("@/lib/clients/upsert", () => ({ syncClientAccountToProjectOverview: jest.fn(async () => undefined) }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

import prisma from "@/lib/prisma";
import { syncClientAccountToMagnet } from "@/lib/clients/sync-magnet";
import { syncClientAccountToProjectOverview } from "@/lib/clients/upsert";
import { archiveClientAccount } from "@/lib/clients/archive";
import { applyClientAccountPatch } from "@/lib/clients/update";

const db = prisma as unknown as {
  clientAccount: { findUnique: jest.Mock; update: jest.Mock };
  project: { updateMany: jest.Mock };
};

beforeEach(() => {
  jest.clearAllMocks();
  db.clientAccount.findUnique.mockResolvedValue({ status: "ACTIVE" });
  db.clientAccount.update.mockResolvedValue({ id: "c1", status: "ARCHIVED", agencyId: "a1" });
  db.project.updateMany.mockResolvedValue({ count: 1 });
});

describe("archiveClientAccount", () => {
  it("archives the client and cancels its projects without the magnet sync", async () => {
    await archiveClientAccount("c1");
    expect(db.clientAccount.update).toHaveBeenCalledWith({ where: { id: "c1" }, data: { status: "ARCHIVED" } });
    expect(db.project.updateMany).toHaveBeenCalledWith({
      where: { clientAccountId: "c1", status: { not: "CANCELED" } },
      data: { status: "CANCELED", endedAt: null },
    });
    expect(syncClientAccountToProjectOverview).toHaveBeenCalledWith("c1");
    expect(syncClientAccountToMagnet).not.toHaveBeenCalled();
  });

  it("leaves the other callers of applyClientAccountPatch unchanged", async () => {
    await applyClientAccountPatch("c1", { status: "ARCHIVED" });
    expect(syncClientAccountToMagnet).toHaveBeenCalledTimes(1);
  });
});
