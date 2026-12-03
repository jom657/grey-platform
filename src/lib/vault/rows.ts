import crypto from "node:crypto";
import { createLogin, updateLogin } from "@/lib/vault/bridge";
import { ensureClientVaultCollection } from "@/lib/vault/collections";
import { isVaultConfigured } from "@/lib/vault/config";
import { recordVaultAudit, type VaultSource } from "@/lib/vault/audit";
import type { CredRow } from "@/lib/vault/redact";
import { getPlatformBrand } from "@/lib/platform/brand";

export type VaultActor = { userId: string | null; role: string; source: VaultSource };
export class VaultSaveError extends Error {}

const NO_CLIENT = "Link this project to a client first — credentials are stored in the client's vault.";
const genRowId = () => crypto.randomUUID();

/** Vault item fields from a credential row (column names differ per section). */
export function rowFields(row: CredRow) {
  const name = (row.platform || row.site || row.label || "Login").trim();
  const url = (row.profileLink || row.liveLink || row.url || "").trim() || null;
  const username = (row.username || row.email || "").trim() || null;
  return { name, url, username };
}

const sameMeta = (a: ReturnType<typeof rowFields>, b: ReturnType<typeof rowFields>) =>
  a.name === b.name && a.url === b.url && a.username === b.username;

async function clientCollection(clientAccountId: string | null): Promise<string> {
  if (!clientAccountId) throw new VaultSaveError(NO_CLIENT);
  const col = await ensureClientVaultCollection(clientAccountId);
  if (!col) throw new VaultSaveError("Vault is not configured");
  return col.name;
}

/**
 * Save path for credential rows (ProjectOverview.sectionData credential
 * sections). New / changed passwords go to the client's Vaultwarden collection;
 * legacy plaintext passwords move there on the next save. Returned rows always
 * have `password: ""` when the vault is configured. Vault items are never deleted:
 * a removed row is only unlinked (audited).
 */
export async function vaultCredentialRows(args: {
  projectId: string;
  clientAccountId: string | null;
  sectionKey: string;
  incoming: CredRow[];
  existing: CredRow[];
  actor: VaultActor;
}): Promise<CredRow[]> {
  const { projectId, clientAccountId, sectionKey, actor } = args;
  const configured = isVaultConfigured();
  const prevById = new Map(args.existing.filter((r) => r._id).map((r) => [r._id, r]));
  let collectionName: string | null = null;
  const getCollection = async () => (collectionName ??= await clientCollection(clientAccountId));
  const audit = (action: "CREATE" | "UPDATE" | "MOVE" | "UNLINK", vaultItemId: string, rowId: string, col: string | null) =>
    recordVaultAudit({
      action, vaultItemId, collectionName: col, rowId, projectId, sectionKey,
      userId: actor.userId, role: actor.role, source: actor.source,
    });

  const out: CredRow[] = [];
  for (const raw of args.incoming) {
    const { passwordSet: _passwordSet, ...row } = raw;
    void _passwordSet;
    const _id = row._id || genRowId();
    const prev = prevById.get(_id);
    let vaultItemId = row.vaultItemId || prev?.vaultItemId || "";
    const newPw = (row.password ?? "").trim();
    const legacyPw = vaultItemId ? "" : (prev?.password ?? "").trim();
    const fields = rowFields(row);

    if (!configured) {
      out.push({ ...row, _id, password: newPw || legacyPw, ...(vaultItemId ? { vaultItemId } : {}) });
      continue;
    }

    const secret = newPw || legacyPw;
    if (secret && vaultItemId) {
      const col = await getCollection();
      await updateLogin(vaultItemId, { collectionName: col, password: secret, ...fields });
      await audit("UPDATE", vaultItemId, _id, col);
    } else if (secret) {
      const col = await getCollection();
      const res = await createLogin({ collectionName: col, ...fields, password: secret, notes: `Added via ${getPlatformBrand().name}` }, "return");
      if (res.duplicate) await updateLogin(res.itemId, { collectionName: col, password: secret });
      vaultItemId = res.itemId;
      await audit(newPw ? "CREATE" : "MOVE", vaultItemId, _id, col);
    } else if (vaultItemId && prev && !sameMeta(fields, rowFields(prev))) {
      const col = await getCollection();
      await updateLogin(vaultItemId, { collectionName: col, ...fields });
      await audit("UPDATE", vaultItemId, _id, col);
    }

    const stored: CredRow = { ...row, _id, password: "" };
    if (vaultItemId) stored.vaultItemId = vaultItemId;
    else delete stored.vaultItemId;
    out.push(stored);
  }

  const kept = new Set(out.map((r) => r._id));
  for (const prev of args.existing) {
    if (prev.vaultItemId && prev._id && !kept.has(prev._id)) await audit("UNLINK", prev.vaultItemId, prev._id, null);
  }
  return out;
}

/** One credential (OverviewCredential rows). Returns the vault item id. */
export async function vaultSingleCredential(args: {
  projectId: string;
  clientAccountId: string | null;
  name: string;
  url?: string | null;
  username?: string | null;
  password: string;
  vaultItemId?: string | null;
  actor: VaultActor;
}): Promise<string> {
  const col = await clientCollection(args.clientAccountId);
  const fields = { name: args.name.trim() || "Login", url: args.url ?? null, username: args.username ?? null };
  const base = { projectId: args.projectId, userId: args.actor.userId, role: args.actor.role, source: args.actor.source, collectionName: col };
  if (args.vaultItemId) {
    await updateLogin(args.vaultItemId, { collectionName: col, password: args.password, ...fields });
    await recordVaultAudit({ ...base, action: "UPDATE", vaultItemId: args.vaultItemId });
    return args.vaultItemId;
  }
  const res = await createLogin({ collectionName: col, ...fields, password: args.password, notes: `Added via ${getPlatformBrand().name}` }, "return");
  if (res.duplicate) await updateLogin(res.itemId, { collectionName: col, password: args.password });
  await recordVaultAudit({ ...base, action: "CREATE", vaultItemId: res.itemId });
  return res.itemId;
}
