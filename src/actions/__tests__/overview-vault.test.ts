jest.mock("@/lib/auth", () => ({ auth: jest.fn().mockResolvedValue({ user: { id: "u1" } }) }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/clients/upsert", () => ({ upsertClientAccountForProject: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    project: { findUnique: jest.fn() },
    user: { findUnique: jest.fn() },
    projectOverview: { findUnique: jest.fn(), upsert: jest.fn() },
    overviewCredential: { findUnique: jest.fn(), aggregate: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
  },
}));
jest.mock("@/lib/vault/rows", () => {
  class VaultSaveError extends Error {}
  return { VaultSaveError, vaultCredentialRows: jest.fn(), vaultSingleCredential: jest.fn() };
});
jest.mock("@/lib/vault/audit", () => ({ recordVaultAudit: jest.fn() }));

import prisma from "@/lib/prisma";
import { vaultCredentialRows, vaultSingleCredential, VaultSaveError } from "@/lib/vault/rows";
import { recordVaultAudit } from "@/lib/vault/audit";
import { updateSectionData, addCredential, deleteCredential } from "@/actions/overview";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const env = process.env;

beforeEach(() => {
  jest.clearAllMocks();
  process.env = { ...env, VAULT_BRIDGE_URL: "https://b", VAULT_BRIDGE_TOKEN: "t" };
  db.project.findUnique.mockResolvedValue({ id: "p1", ownerId: "o", clientAccountId: "cla", clientUsers: [] });
  db.user.findUnique.mockResolvedValue({ role: "MEMBER" });
});
afterEach(() => {
  process.env = env;
});

it("routes credential sections through the vault and stores the result", async () => {
  db.projectOverview.findUnique.mockResolvedValue({
    sectionData: JSON.stringify({ allLogins: [{ _id: "a", password: "", vaultItemId: "v1" }] }),
  });
  (vaultCredentialRows as jest.Mock).mockImplementation(async ({ incoming }) =>
    incoming.map((r: Record<string, string>) => ({ ...r, password: "", vaultItemId: "v2" }))
  );
  const res = await updateSectionData("p1", "allLogins", [{ _id: "a", platform: "WP", password: "new" }]);
  expect(vaultCredentialRows).toHaveBeenCalledWith(
    expect.objectContaining({
      projectId: "p1",
      clientAccountId: "cla",
      sectionKey: "allLogins",
      existing: [{ _id: "a", password: "", vaultItemId: "v1" }],
      actor: { userId: "u1", role: "MEMBER", source: "ui" },
    })
  );
  const saved = JSON.parse(db.projectOverview.upsert.mock.calls[0][0].update.sectionData);
  expect(saved.allLogins[0]).toEqual({ _id: "a", platform: "WP", password: "", vaultItemId: "v2" });
  expect(res).toEqual({ success: true, rows: [{ _id: "a", platform: "WP", password: "", vaultItemId: "v2", passwordSet: "1" }] });
});

it("leaves non-credential sections untouched", async () => {
  db.projectOverview.findUnique.mockResolvedValue({ sectionData: "{}" });
  expect(await updateSectionData("p1", "keywords", [{ keyword: "x" }])).toEqual({ success: true });
  expect(vaultCredentialRows).not.toHaveBeenCalled();
});

it("surfaces a VaultSaveError as a failed save without writing", async () => {
  db.projectOverview.findUnique.mockResolvedValue({ sectionData: "{}" });
  (vaultCredentialRows as jest.Mock).mockRejectedValue(new VaultSaveError("Link this project to a client first"));
  expect(await updateSectionData("p1", "allLogins", [{ _id: "a", password: "x" }])).toEqual({
    success: false,
    error: "Link this project to a client first",
  });
  expect(db.projectOverview.upsert).not.toHaveBeenCalled();
});

it("vaults an OverviewCredential password and never returns it", async () => {
  db.projectOverview = { ...db.projectOverview, findUnique: jest.fn().mockResolvedValue({ projectId: "p1" }) };
  (prisma as unknown as Record<string, unknown>).projectOverview = db.projectOverview;
  db.overviewCredential.aggregate.mockResolvedValue({ _max: { position: 0 } });
  db.overviewCredential.create.mockImplementation(async ({ data }) => ({ id: "c1", ...data }));
  (vaultSingleCredential as jest.Mock).mockResolvedValue("v9");
  const res = await addCredential("ov1", { section: "Hosting", label: "WP", password: "pw" });
  expect(vaultSingleCredential).toHaveBeenCalledWith(expect.objectContaining({ clientAccountId: "cla", name: "WP", password: "pw" }));
  expect(db.overviewCredential.create.mock.calls[0][0].data).toEqual(expect.objectContaining({ password: null, vaultItemId: "v9" }));
  expect(res.credential).not.toHaveProperty("password");
  expect(res.credential).toEqual(expect.objectContaining({ passwordSet: true }));
});

it("audits an unlink when deleting a vaulted credential", async () => {
  db.overviewCredential.findUnique.mockResolvedValue({ id: "c1", vaultItemId: "v9", overview: { projectId: "p1" } });
  await deleteCredential("c1");
  expect(recordVaultAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "UNLINK", vaultItemId: "v9" }));
  expect(db.overviewCredential.delete).toHaveBeenCalled();
});
