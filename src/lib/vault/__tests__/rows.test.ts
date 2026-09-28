jest.mock("@/lib/vault/collections", () => ({
  ensureClientVaultCollection: jest.fn().mockResolvedValue({ name: "Clients/X", vaultCollectionId: "c1" }),
}));
jest.mock("@/lib/vault/bridge", () => ({ createLogin: jest.fn(), updateLogin: jest.fn() }));
jest.mock("@/lib/vault/audit", () => ({ recordVaultAudit: jest.fn() }));

import { createLogin, updateLogin } from "@/lib/vault/bridge";
import { recordVaultAudit } from "@/lib/vault/audit";
import { vaultCredentialRows, vaultSingleCredential, VaultSaveError } from "@/lib/vault/rows";

const actor = { userId: "u1", role: "ADMIN", source: "ui" as const };
const env = process.env;
beforeEach(() => {
  jest.clearAllMocks();
  process.env = { ...env, VAULT_BRIDGE_URL: "https://b", VAULT_BRIDGE_TOKEN: "t" };
});
afterEach(() => {
  process.env = env;
});
const run = (
  incoming: Record<string, string>[],
  existing: Record<string, string>[] = [],
  clientAccountId: string | null = "cla"
) => vaultCredentialRows({ projectId: "p1", clientAccountId, sectionKey: "allLogins", incoming, existing, actor });

it("creates a vault item for a new password and stores an empty password", async () => {
  (createLogin as jest.Mock).mockResolvedValue({ itemId: "v1", collectionId: "c1", duplicate: false });
  const out = await run([{ _id: "a", platform: "GoDaddy", profileLink: "https://godaddy.com", username: "joe", password: "pw1" }]);
  expect(createLogin).toHaveBeenCalledWith(
    expect.objectContaining({ collectionName: "Clients/X", name: "GoDaddy", url: "https://godaddy.com", username: "joe", password: "pw1" }),
    "return"
  );
  expect(out).toEqual([
    { _id: "a", platform: "GoDaddy", profileLink: "https://godaddy.com", username: "joe", password: "", vaultItemId: "v1" },
  ]);
  expect(recordVaultAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "CREATE", vaultItemId: "v1", rowId: "a" }));
});

it("updates the existing item when the password changes", async () => {
  await run([{ _id: "a", platform: "GoDaddy", password: "pw2" }], [{ _id: "a", platform: "GoDaddy", password: "", vaultItemId: "v1" }]);
  expect(updateLogin).toHaveBeenCalledWith("v1", expect.objectContaining({ password: "pw2" }));
  expect(createLogin).not.toHaveBeenCalled();
});

it("keeps the vault link when the password comes back blank (client dropped vaultItemId)", async () => {
  const out = await run([{ _id: "a", platform: "GoDaddy", password: "" }], [{ _id: "a", platform: "GoDaddy", password: "", vaultItemId: "v1" }]);
  expect(out[0]).toEqual(expect.objectContaining({ vaultItemId: "v1", password: "" }));
  expect(updateLogin).not.toHaveBeenCalled();
});

it("moves a legacy plaintext password into the vault on save", async () => {
  (createLogin as jest.Mock).mockResolvedValue({ itemId: "v7", collectionId: "c1", duplicate: false });
  const out = await run([{ _id: "a", platform: "WP", password: "" }], [{ _id: "a", platform: "WP", password: "legacy" }]);
  expect(createLogin).toHaveBeenCalledWith(expect.objectContaining({ password: "legacy" }), "return");
  expect(out[0].vaultItemId).toBe("v7");
  expect(recordVaultAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "MOVE" }));
});

it("updates the matching item on a duplicate", async () => {
  (createLogin as jest.Mock).mockResolvedValue({ itemId: "v3", collectionId: "c1", duplicate: true });
  await run([{ _id: "a", platform: "WP", password: "new" }]);
  expect(updateLogin).toHaveBeenCalledWith("v3", expect.objectContaining({ password: "new" }));
});

it("syncs metadata changes to the vault", async () => {
  await run([{ _id: "a", platform: "WordPress admin", password: "" }], [{ _id: "a", platform: "WP", password: "", vaultItemId: "v1" }]);
  expect(updateLogin).toHaveBeenCalledWith("v1", expect.objectContaining({ name: "WordPress admin" }));
});

it("audits unlinks for removed vaulted rows", async () => {
  await run([], [{ _id: "a", platform: "WP", password: "", vaultItemId: "v1" }]);
  expect(recordVaultAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "UNLINK", vaultItemId: "v1" }));
});

it("refuses to vault without a linked client", async () => {
  await expect(run([{ _id: "a", platform: "WP", password: "x" }], [], null)).rejects.toBeInstanceOf(VaultSaveError);
});

it("does not require a client for rows without secrets", async () => {
  const out = await run([{ _id: "a", platform: "WP", password: "" }], [], null);
  expect(out).toEqual([{ _id: "a", platform: "WP", password: "" }]);
});

it("keeps plaintext behavior when the vault isn't configured", async () => {
  delete process.env.VAULT_BRIDGE_URL;
  const out = await run([{ _id: "a", platform: "WP", password: "" }], [{ _id: "a", platform: "WP", password: "legacy" }]);
  expect(out[0].password).toBe("legacy");
  expect(createLogin).not.toHaveBeenCalled();
});

it("assigns ids to rows that have none and drops passwordSet", async () => {
  const out = await run([{ platform: "FB", password: "", passwordSet: "1" }]);
  expect(out[0]._id).toMatch(/^[0-9a-f-]{36}$/);
  expect(out[0].passwordSet).toBeUndefined();
});

it("vaults a single credential (OverviewCredential rows)", async () => {
  (createLogin as jest.Mock).mockResolvedValue({ itemId: "v5", collectionId: "c1", duplicate: false });
  expect(
    await vaultSingleCredential({ projectId: "p1", clientAccountId: "cla", name: "WP", password: "x", actor })
  ).toBe("v5");
  await vaultSingleCredential({ projectId: "p1", clientAccountId: "cla", name: "WP", password: "y", vaultItemId: "v5", actor });
  expect(updateLogin).toHaveBeenCalledWith("v5", expect.objectContaining({ password: "y" }));
});
