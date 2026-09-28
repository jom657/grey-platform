jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    vaultCollection: {
      findUnique: jest.fn(),
      upsert: jest.fn(async ({ create }: { create: Record<string, unknown> }) => create),
    },
    clientAccount: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/vault/bridge", () => ({ ensureCollection: jest.fn() }));

import prisma from "@/lib/prisma";
import { ensureCollection } from "@/lib/vault/bridge";
import { ensureClientVaultCollection } from "@/lib/vault/collections";

const db = prisma as unknown as {
  vaultCollection: { findUnique: jest.Mock; upsert: jest.Mock };
  clientAccount: { findUnique: jest.Mock };
};
const env = process.env;
beforeEach(() => {
  jest.clearAllMocks();
  process.env = { ...env, VAULT_BRIDGE_URL: "https://b", VAULT_BRIDGE_TOKEN: "t" };
});
afterEach(() => {
  process.env = env;
});

it("returns the existing link without calling the bridge", async () => {
  db.vaultCollection.findUnique.mockResolvedValue({ name: "Clients/X", vaultCollectionId: "c1" });
  expect(await ensureClientVaultCollection("cla")).toEqual({ name: "Clients/X", vaultCollectionId: "c1" });
  expect(ensureCollection).not.toHaveBeenCalled();
});

it("creates + links the collection by id", async () => {
  db.vaultCollection.findUnique.mockResolvedValue(null);
  db.clientAccount.findUnique.mockResolvedValue({ businessName: "Rise Up" });
  (ensureCollection as jest.Mock).mockResolvedValue({ id: "c9", name: "Clients/Rise Up", created: true });
  expect(await ensureClientVaultCollection("cla")).toEqual({ name: "Clients/Rise Up", vaultCollectionId: "c9" });
  expect(ensureCollection).toHaveBeenCalledWith("Clients/Rise Up");
});

it("no-ops when the vault isn't configured", async () => {
  delete process.env.VAULT_BRIDGE_URL;
  expect(await ensureClientVaultCollection("cla")).toBeNull();
  expect(db.vaultCollection.findUnique).not.toHaveBeenCalled();
});
