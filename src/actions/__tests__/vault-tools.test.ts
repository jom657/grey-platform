jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));
jest.mock("@/lib/agents/auth", () => ({ requireAdmin: jest.fn(), requireAdminOrManager: jest.fn() }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    vaultEntry: { create: jest.fn(async ({ data }) => ({ id: "e1", ...data })), findUnique: jest.fn(), findMany: jest.fn() },
    vaultCollection: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/vault/bridge", () => {
  class VaultBridgeError extends Error {
    constructor(message: string, public status: number, public code?: string) {
      super(message);
    }
  }
  return {
    VaultBridgeError,
    listAgencyItems: jest.fn(),
    syncVault: jest.fn().mockResolvedValue(undefined),
    revealAgencyPassword: jest.fn(),
    createLogin: jest.fn(),
    revealClientPassword: jest.fn(),
  };
});
jest.mock("@/lib/vault/collections", () => ({ ensureClientVaultCollection: jest.fn() }));
jest.mock("@/lib/vault/audit", () => ({ recordVaultAudit: jest.fn() }));
jest.mock("@/lib/vault/rows", () => ({ vaultCredentialRows: jest.fn() }));

import { requireAdminOrManager } from "@/lib/agents/auth";
import prisma from "@/lib/prisma";
import { listAgencyItems, revealAgencyPassword, createLogin, syncVault, VaultBridgeError } from "@/lib/vault/bridge";
import { ensureClientVaultCollection } from "@/lib/vault/collections";
import { recordVaultAudit } from "@/lib/vault/audit";
import { __resetRevealLimit } from "@/lib/vault/rate-limit";
import { clearAgencyItems } from "@/lib/vault/agency-items";
import {
  listAgencyCredentials,
  revealAgencyCredential,
  saveVaultLogin,
} from "@/actions/vault";

const db = prisma as unknown as { vaultEntry: { create: jest.Mock } };
const env = process.env;
const asTeam = (role: string) => (requireAdminOrManager as jest.Mock).mockResolvedValue({ userId: "u1", role });
const item = (id: string, collection: "Agency/Company" | "Agency/Tools") => ({
  id,
  name: id,
  url: null,
  username: null,
  collection,
  revisionDate: "d",
});

beforeEach(() => {
  jest.clearAllMocks();
  clearAgencyItems();
  __resetRevealLimit();
  process.env = {
    ...env,
    VAULT_BRIDGE_URL: "https://b",
    VAULT_BRIDGE_TOKEN: "t",
    VAULT_BRIDGE_AGENCY_TOKEN: "a",
    VAULTWARDEN_WEB_URL: "https://vw",
  };
});
afterEach(() => {
  process.env = env;
});

it("marks Company items revealable only for admins/managers, links only for admins", async () => {
  asTeam("MEMBER");
  (listAgencyItems as jest.Mock).mockResolvedValue([item("t", "Agency/Tools"), item("c", "Agency/Company")]);
  const res = await listAgencyCredentials();
  if (!res.ok) throw new Error(res.error);
  const rows = res.rows;
  expect(rows.map((r) => [r.id, r.canReveal])).toEqual([["t", true], ["c", false]]);
  expect(rows.every((r) => r.webUrl === null)).toBe(true);

  clearAgencyItems();
  asTeam("ADMIN");
  const adminRes = await listAgencyCredentials();
  if (!adminRes.ok) throw new Error(adminRes.error);
  expect(adminRes.rows.every((r) => r.canReveal)).toBe(true);
  expect(adminRes.rows[0].webUrl).toBe("https://vw/#/vault?itemId=t");
});

it("refuses a MEMBER revealing a Company item without calling the bridge reveal", async () => {
  asTeam("MEMBER");
  (listAgencyItems as jest.Mock).mockResolvedValue([item("c", "Agency/Company")]);
  expect(await revealAgencyCredential("c")).toEqual({ ok: false, error: "Admins and managers only" });
  expect(revealAgencyPassword).not.toHaveBeenCalled();
});

it("reveals a Tools item for a MEMBER and audits first", async () => {
  asTeam("MEMBER");
  (listAgencyItems as jest.Mock).mockResolvedValue([item("t", "Agency/Tools")]);
  (revealAgencyPassword as jest.Mock).mockResolvedValue({ password: "p", collection: "Agency/Tools" });
  expect(await revealAgencyCredential("t")).toEqual({ ok: true, password: "p" });
  expect(recordVaultAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "REVEAL", vaultItemId: "t", collectionName: "Agency/Tools" }));
});

it("discards a password when the bridge reports a different collection", async () => {
  asTeam("MEMBER");
  (listAgencyItems as jest.Mock).mockResolvedValue([item("t", "Agency/Tools")]);
  (revealAgencyPassword as jest.Mock).mockResolvedValue({ password: "p", collection: "Agency/Company" });
  expect(await revealAgencyCredential("t")).toEqual({ ok: false, error: "Admins and managers only" });
});

it("saves agency logins create-only and maps duplicates", async () => {
  asTeam("MEMBER");
  (createLogin as jest.Mock).mockRejectedValue(new VaultBridgeError("dup", 409, "DUPLICATE"));
  expect(await saveVaultLogin({ scope: "AGENCY_TOOLS", name: "Ahrefs", password: "p" })).toEqual({
    ok: false,
    error: "Already in the vault",
  });
  expect(createLogin).toHaveBeenCalledWith(expect.objectContaining({ collectionName: "Agency/Tools" }), "error");
});

it("saves a client login into the client's collection and records an entry", async () => {
  asTeam("MANAGER");
  (ensureClientVaultCollection as jest.Mock).mockResolvedValue({ name: "Clients/X", vaultCollectionId: "c1" });
  (createLogin as jest.Mock).mockResolvedValue({ itemId: "v1", collectionId: "c1", duplicate: false });
  expect(await saveVaultLogin({ scope: "CLIENT", clientAccountId: "cla", name: "WP", password: "p" })).toEqual({
    ok: true,
    entryId: "e1",
  });
  expect(db.vaultEntry.create).toHaveBeenCalledWith({
    data: expect.objectContaining({ scope: "CLIENT", clientAccountId: "cla", collectionName: "Clients/X", vaultItemId: "v1", createdById: "u1" }),
  });
  expect(JSON.stringify(db.vaultEntry.create.mock.calls[0][0])).not.toContain('"p"');
});

it("validates input", async () => {
  asTeam("ADMIN");
  expect(await saveVaultLogin({ scope: "CLIENT", name: "WP", password: "p" })).toEqual({ ok: false, error: "Pick a client" });
  expect(await saveVaultLogin({ scope: "AGENCY_TOOLS", name: " ", password: "p" })).toEqual({
    ok: false,
    error: "Name and password are required",
  });
});

it("syncs the vault and bypasses the cache when refreshing, not otherwise", async () => {
  asTeam("MEMBER");
  (listAgencyItems as jest.Mock).mockResolvedValueOnce([]).mockResolvedValueOnce([item("t", "Agency/Tools")]);
  expect(await listAgencyCredentials()).toEqual({ ok: true, rows: [] });
  expect(syncVault).not.toHaveBeenCalled();
  const fresh = await listAgencyCredentials({ refresh: true });
  expect(syncVault).toHaveBeenCalledWith("agency");
  if (!fresh.ok) throw new Error(fresh.error);
  expect(fresh.rows.map((r) => r.id)).toEqual(["t"]);
});

it("still lists (from the bridge copy) if the sync fails", async () => {
  asTeam("MEMBER");
  (syncVault as jest.Mock).mockRejectedValueOnce(new Error("rate limited"));
  (listAgencyItems as jest.Mock).mockResolvedValue([item("t", "Agency/Tools")]);
  const res = await listAgencyCredentials({ refresh: true });
  if (!res.ok) throw new Error(res.error);
  expect(res.rows.map((r) => r.id)).toEqual(["t"]);
});

it("returns a clean error instead of throwing when the bridge list call fails", async () => {
  asTeam("MEMBER");
  (listAgencyItems as jest.Mock).mockRejectedValue(new Error("bridge down"));
  const res = await listAgencyCredentials({ refresh: true });
  expect(res.ok).toBe(false);
  if (!res.ok) expect(res.error).toMatch(/vault bridge isn't responding/i);
});
