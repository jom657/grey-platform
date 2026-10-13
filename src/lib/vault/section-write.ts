// Shared write/list core for client credential rows (ProjectOverview.sectionData
// credential sections). Used by the UI (src/actions/overview.ts updateSectionData)
// and the vault MCP tools (src/lib/vault/mcp-tools.ts) so they can never drift on
// how a password is stored: new/changed passwords go to the client's Vaultwarden
// collection via vaultCredentialRows; the persisted row keeps only `vaultItemId`.
// No read path here ever returns a password.

import crypto from "node:crypto";
import prisma from "@/lib/prisma";
import { CREDENTIAL_SECTIONS, redactSectionData, type CredRow } from "@/lib/vault/redact";
import { vaultCredentialRows, rowFields, type VaultActor } from "@/lib/vault/rows";
import { isVaultConfigured } from "@/lib/vault/config";

export class VaultSectionError extends Error {}

const NO_CLIENT = "Link this project to a client first — credentials are stored in the client's vault.";

async function loadSectionData(projectId: string): Promise<Record<string, unknown>> {
  const row = await prisma.projectOverview.findUnique({
    where: { projectId },
    select: { sectionData: true },
  });
  if (!row?.sectionData) return {};
  try {
    return JSON.parse(row.sectionData) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/**
 * Write a full credential section's rows: route new/changed passwords to the
 * client's Vaultwarden collection (vaultCredentialRows), persist the redacted
 * rows into ProjectOverview.sectionData, and return the redacted rows. Mirrors
 * updateSectionData's credential branch.
 */
export async function saveCredentialSection(args: {
  projectId: string;
  clientAccountId: string | null;
  sectionKey: string;
  incoming: CredRow[];
  actor: VaultActor;
}): Promise<CredRow[]> {
  if (!CREDENTIAL_SECTIONS.has(args.sectionKey)) throw new VaultSectionError("Not a credential section");
  const current = await loadSectionData(args.projectId);
  const prevRows = Array.isArray(current[args.sectionKey]) ? (current[args.sectionKey] as CredRow[]) : [];

  const stored = await vaultCredentialRows({
    projectId: args.projectId,
    clientAccountId: args.clientAccountId,
    sectionKey: args.sectionKey,
    incoming: args.incoming,
    existing: prevRows,
    actor: args.actor,
  });

  const merged = { ...current, [args.sectionKey]: stored };
  await prisma.projectOverview.upsert({
    where: { projectId: args.projectId },
    create: { projectId: args.projectId, sectionData: JSON.stringify(merged) },
    update: { sectionData: JSON.stringify(merged) },
  });

  return redactSectionData({ [args.sectionKey]: stored })[args.sectionKey] as CredRow[];
}

export type ClientLoginSummary = {
  section: string;
  rowId: string;
  name: string;
  url: string | null;
  username: string | null;
  passwordSet: boolean;
};

const rowSummary = (section: string, row: CredRow): ClientLoginSummary => {
  const f = rowFields(row);
  const has = (row.password ?? "").trim() !== "" || (row.vaultItemId ?? "") !== "";
  return { section, rowId: row._id ?? "", name: f.name, url: f.url, username: f.username, passwordSet: has };
};

/** Redacted list of every credential row across a project's credential sections. Never a password. */
export async function listClientLoginRows(projectId: string): Promise<ClientLoginSummary[]> {
  const current = await loadSectionData(projectId);
  const out: ClientLoginSummary[] = [];
  for (const section of CREDENTIAL_SECTIONS) {
    const rows = current[section];
    if (!Array.isArray(rows)) continue;
    for (const raw of rows) {
      if (raw && typeof raw === "object") out.push(rowSummary(section, raw as CredRow));
    }
  }
  return out;
}

export type PutLoginInput = {
  projectId: string;
  clientAccountId: string | null;
  section: string;
  rowId?: string;
  name?: string;
  url?: string;
  username?: string;
  password?: string;
  notes?: string;
  actor: VaultActor;
};

/**
 * Create (no rowId) or update (rowId) ONE credential row in a project's
 * credential section. A provided password is routed to the client's Vaultwarden
 * collection; the stored row keeps only `vaultItemId`. Requires the vault to be
 * configured so an agent-submitted password is never written as plaintext.
 */
export async function putClientLoginRow(input: PutLoginInput): Promise<ClientLoginSummary> {
  if (!isVaultConfigured()) throw new VaultSectionError("Vault is not configured");
  if (!CREDENTIAL_SECTIONS.has(input.section)) throw new VaultSectionError("Not a credential section");
  if (!input.clientAccountId) throw new VaultSectionError(NO_CLIENT);

  const current = await loadSectionData(input.projectId);
  const rows: CredRow[] = Array.isArray(current[input.section]) ? [...(current[input.section] as CredRow[])] : [];

  // Only the fields the agent set are mapped onto the section's row shape.
  const patch: CredRow = {};
  if (input.name !== undefined) patch.platform = input.name;
  if (input.url !== undefined) patch.url = input.url;
  if (input.username !== undefined) patch.username = input.username;
  if (input.password !== undefined) patch.password = input.password;
  if (input.notes !== undefined) patch.notes = input.notes;

  let targetId = input.rowId;
  if (targetId) {
    const idx = rows.findIndex((r) => r._id === targetId);
    if (idx === -1) throw new VaultSectionError("No credential row with that rowId in this section");
    rows[idx] = { ...rows[idx], ...patch };
  } else {
    if (!(input.password ?? "").trim()) throw new VaultSectionError("A password is required to create a login");
    if (!(input.name ?? "").trim()) throw new VaultSectionError("A name is required to create a login");
    targetId = crypto.randomUUID();
    rows.push({ _id: targetId, ...patch });
  }

  const stored = await saveCredentialSection({
    projectId: input.projectId,
    clientAccountId: input.clientAccountId,
    sectionKey: input.section,
    incoming: rows,
    actor: input.actor,
  });

  const savedRow = stored.find((r) => r._id === targetId);
  if (!savedRow) throw new VaultSectionError("Login was not stored");
  return rowSummary(input.section, savedRow);
}
