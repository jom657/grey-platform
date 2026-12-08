/**
 * @jest-environment node
 */
// B5 fix: the Data sources card is the only editor of an existing client's GBP /
// LSA ids. The client edit form, MCP update_client_details and REST (all
// applyClientAccountPatch) can't write them: the patch schema strips them, so a
// stale form can't deactivate ids set on the card. createClientAccount may still
// seed a new client's ids (mirrored into ClientDataSourceId in one transaction).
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
jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));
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
  it("a patch carrying gbpLocationIds / lsaCustomerId never changes ClientDataSourceId rows or the columns", async () => {
    await applyClientAccountPatch("c1", {
      phone: "555",
      gbpLocationIds: "accounts/1/locations/9, 8",
      lsaCustomerId: "222-000-0002",
    });
    expect(sync).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
    const data = db.clientAccount.update.mock.calls[0][0].data;
    expect(data).toEqual({ phone: "555" });
    expect(data).not.toHaveProperty("gbpLocationIds");
    expect(data).not.toHaveProperty("lsaCustomerId");
  });

  it("clearing the fields (a stale form) doesn't clear the ids either", async () => {
    await applyClientAccountPatch("c1", { gbpLocationIds: "", lsaCustomerId: null, notes: "x" });
    expect(sync).not.toHaveBeenCalled();
    expect(db.clientAccount.update.mock.calls[0][0].data).toEqual({ notes: "x" });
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
