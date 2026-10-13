jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { projectOverview: { findUnique: jest.fn(), upsert: jest.fn() } },
}));
jest.mock("@/lib/vault/collections", () => ({
  ensureClientVaultCollection: jest.fn().mockResolvedValue({ name: "Clients/X", vaultCollectionId: "c1" }),
}));
jest.mock("@/lib/vault/bridge", () => ({ createLogin: jest.fn(), updateLogin: jest.fn() }));
jest.mock("@/lib/vault/audit", () => ({ recordVaultAudit: jest.fn() }));

import prisma from "@/lib/prisma";
import { createLogin, updateLogin } from "@/lib/vault/bridge";
import { listClientLoginRows, putClientLoginRow, VaultSectionError } from "@/lib/vault/section-write";

const po = (prisma as unknown as { projectOverview: { findUnique: jest.Mock; upsert: jest.Mock } }).projectOverview;
const actor = { userId: "k1", role: "api", source: "mcp" as const };
const env = process.env;

beforeEach(() => {
  jest.clearAllMocks();
  process.env = { ...env, VAULT_BRIDGE_URL: "https://b", VAULT_BRIDGE_TOKEN: "t" };
  po.upsert.mockResolvedValue({});
});
afterEach(() => {
  process.env = env;
});

const setSection = (sd: Record<string, unknown>) => po.findUnique.mockResolvedValue({ sectionData: JSON.stringify(sd) });
const persistedSection = (key: string) => JSON.parse(po.upsert.mock.calls[0][0].update.sectionData)[key];

describe("listClientLoginRows", () => {
  it("lists logins and never returns a password", async () => {
    setSection({ allLogins: [{ _id: "a", platform: "WP", username: "joe", password: "secret", url: "https://wp" }] });
    const out = await listClientLoginRows("p1");
    expect(out).toEqual([
      { section: "allLogins", rowId: "a", name: "WP", url: "https://wp", username: "joe", passwordSet: true },
    ]);
    expect(JSON.stringify(out)).not.toContain("secret");
  });

  it("marks passwordSet from a vaultItemId even with a blank password", async () => {
    setSection({ allLogins: [{ _id: "a", platform: "WP", password: "", vaultItemId: "v1" }] });
    expect((await listClientLoginRows("p1"))[0].passwordSet).toBe(true);
  });
});

describe("putClientLoginRow — create", () => {
  it("routes the password to Vaultwarden and persists a redacted row", async () => {
    setSection({});
    (createLogin as jest.Mock).mockResolvedValue({ itemId: "v1", collectionId: "c1", duplicate: false });
    const out = await putClientLoginRow({
      projectId: "p1", clientAccountId: "cla", section: "allLogins",
      name: "WordPress", username: "admin", url: "https://wp", password: "pw", actor,
    });
    expect(createLogin).toHaveBeenCalledWith(
      expect.objectContaining({ collectionName: "Clients/X", name: "WordPress", username: "admin", password: "pw" }),
      "return"
    );
    expect(out).toEqual(expect.objectContaining({ section: "allLogins", name: "WordPress", username: "admin", passwordSet: true }));
    expect(out.rowId).toMatch(/^[0-9a-f-]{36}$/);
    const row = persistedSection("allLogins")[0];
    expect(row.password).toBe("");
    expect(row.vaultItemId).toBe("v1");
  });

  it("requires a name and a password to create", async () => {
    setSection({});
    await expect(
      putClientLoginRow({ projectId: "p1", clientAccountId: "cla", section: "allLogins", password: "x", actor })
    ).rejects.toBeInstanceOf(VaultSectionError);
    await expect(
      putClientLoginRow({ projectId: "p1", clientAccountId: "cla", section: "allLogins", name: "WP", actor })
    ).rejects.toBeInstanceOf(VaultSectionError);
  });
});

describe("putClientLoginRow — update", () => {
  it("updates an existing login by rowId without creating", async () => {
    setSection({ allLogins: [{ _id: "a", platform: "WP", password: "", vaultItemId: "v1" }] });
    const out = await putClientLoginRow({
      projectId: "p1", clientAccountId: "cla", section: "allLogins", rowId: "a", password: "newpw", actor,
    });
    expect(updateLogin).toHaveBeenCalledWith("v1", expect.objectContaining({ password: "newpw" }));
    expect(createLogin).not.toHaveBeenCalled();
    expect(out.rowId).toBe("a");
  });

  it("refuses an unknown rowId", async () => {
    setSection({ allLogins: [{ _id: "a" }] });
    await expect(
      putClientLoginRow({ projectId: "p1", clientAccountId: "cla", section: "allLogins", rowId: "zzz", password: "x", actor })
    ).rejects.toBeInstanceOf(VaultSectionError);
  });
});

describe("putClientLoginRow — guards", () => {
  it("refuses to write when the vault is not configured", async () => {
    delete process.env.VAULT_BRIDGE_URL;
    await expect(
      putClientLoginRow({ projectId: "p1", clientAccountId: "cla", section: "allLogins", name: "WP", password: "x", actor })
    ).rejects.toBeInstanceOf(VaultSectionError);
  });

  it("refuses to write without a linked client", async () => {
    await expect(
      putClientLoginRow({ projectId: "p1", clientAccountId: null, section: "allLogins", name: "WP", password: "x", actor })
    ).rejects.toBeInstanceOf(VaultSectionError);
  });
});
