/**
 * @jest-environment node
 */
// B3: the client edit form, the MCP update tool (both applyClientAccountPatch) and
// createClientAccount still write the legacy gbpLocationIds / lsaCustomerId
// columns; they mirror them into ClientDataSourceId in the same transaction, so a
// new id is never lost before the data sources card (B5) exists.
jest.mock("@/lib/prisma", () => {
  const db: Record<string, unknown> = {
    clientAccount: { findUnique: jest.fn(), update: jest.fn(), create: jest.fn() },
    project: { updateMany: jest.fn() },
  };
  db.$transaction = jest.fn(async (fn: (tx: unknown) => unknown) => fn(db));
  return { __esModule: true, default: db };
});
jest.mock("@/lib/platform/data-source-ids", () => ({
  ...jest.requireActual("@/lib/platform/data-source-ids"),
  syncClientDataSourceIds: jest.fn(async () => {}),
}));
jest.mock("@/lib/agencies/google", () => ({ clearAgencyGoogleCache: jest.fn() }));
jest.mock("@/lib/clients/sync-magnet", () => ({ syncClientAccountToMagnet: jest.fn() }));
jest.mock("@/lib/clients/upsert", () => ({ syncClientAccountToProjectOverview: jest.fn(async () => undefined) }));
jest.mock("@/lib/agents/auth", () => ({ requireAdminOrManager: jest.fn(async () => ({ userId: "u", role: "ADMIN" })) }));
jest.mock("@/lib/vault/queue", () => ({ enqueueVaultCollection: jest.fn(async () => {}) }));
jest.mock("@/lib/agencies/drive-folders", () => ({ queueClientDriveFolder: jest.fn() }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

import prisma from "@/lib/prisma";
import { DataSourceIdTakenError, syncClientDataSourceIds } from "@/lib/platform/data-source-ids";
import { applyClientAccountPatch } from "@/lib/clients/update";
import { createClientAccount } from "@/actions/clients";

const db = prisma as unknown as {
  $transaction: jest.Mock;
  clientAccount: { update: jest.Mock; create: jest.Mock; findUnique: jest.Mock };
};
const sync = syncClientDataSourceIds as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  db.clientAccount.update.mockResolvedValue({ id: "c1", agencyId: "agency_b", status: "ACTIVE" });
  db.clientAccount.create.mockResolvedValue({ id: "c_new", agencyId: "agency_b" });
});

describe("applyClientAccountPatch", () => {
  it("mirrors the GBP and LSA id fields into ClientDataSourceId in the same transaction", async () => {
    await applyClientAccountPatch("c1", { gbpLocationIds: "accounts/1/locations/9, 8", lsaCustomerId: "222-000-0002" });
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(sync).toHaveBeenCalledWith(prisma, "c1", { GOOGLE_GBP: "accounts/1/locations/9, 8", GOOGLE_ADS: "222-000-0002" });
  });

  it("a cleared field clears that service's ids", async () => {
    await applyClientAccountPatch("c1", { lsaCustomerId: "" });
    expect(sync).toHaveBeenCalledWith(prisma, "c1", { GOOGLE_ADS: null });
  });

  it("a patch without id fields doesn't touch the ids", async () => {
    await applyClientAccountPatch("c1", { phone: "555" });
    expect(sync).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("an id on another agency's client refuses the whole edit", async () => {
    sync.mockRejectedValueOnce(new DataSourceIdTakenError("GOOGLE_ADS", "1110000001"));
    await expect(applyClientAccountPatch("c1", { lsaCustomerId: "1110000001" })).rejects.toBeInstanceOf(DataSourceIdTakenError);
  });
});

describe("createClientAccount", () => {
  it("records the new client's ids in the same transaction", async () => {
    db.clientAccount.findUnique.mockResolvedValue(null);
    await createClientAccount({ businessName: "Acme", agencyId: "agency_b", gbpLocationIds: "9" }).catch(() => {});
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(sync).toHaveBeenCalledWith(prisma, "c_new", { GOOGLE_GBP: "9" });
  });
});
