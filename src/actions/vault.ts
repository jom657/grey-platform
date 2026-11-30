"use server";

import { featureClientWhere } from "@/lib/agencies/features";
import { clientScopeWhere, getAgencyScope } from "@/lib/agencies/scope";
import prisma from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { CREDENTIAL_SECTIONS, type CredRow } from "@/lib/vault/redact";
import { resolveProjectRevealAccess, TEAM_ROLES } from "@/lib/vault/access";
import { checkRevealLimit } from "@/lib/vault/rate-limit";
import { recordVaultAudit } from "@/lib/vault/audit";
import {
  revealClientPassword,
  listAgencyItems,
  revealAgencyPassword,
  createLogin,
  syncVault,
  VaultBridgeError,
  type AgencyItem,
} from "@/lib/vault/bridge";
import { requireAdmin, requireAdminOrManager } from "@/lib/agents/auth";
import { getPlatformBrand } from "@/lib/platform/brand";
import { ensureClientVaultCollection } from "@/lib/vault/collections";
import type { VaultScope } from "@prisma/client";
import { vaultCredentialRows } from "@/lib/vault/rows";
import { AGENCY_COLLECTION, isAgencyVaultConfigured, isVaultConfigured, vaultWebUrl } from "@/lib/vault/config";
import { revalidatePath } from "next/cache";

type RevealResult = { ok: true; password: string } | { ok: false; error: string };

async function sessionUserId(): Promise<string | null> {
  const s = await auth();
  return s?.user?.id ?? null;
}

function limitError(userId: string): RevealResult | null {
  const limit = checkRevealLimit(userId);
  return limit.ok ? null : { ok: false, error: `Too many reveals — try again in ${Math.ceil(limit.retryAfterSec / 60)} min` };
}

async function clientCollectionFor(clientAccountId: string | null): Promise<string | null> {
  if (!clientAccountId) return null;
  const col = await prisma.vaultCollection.findUnique({ where: { clientAccountId }, select: { name: true } });
  return col?.name ?? null;
}

/** Shared tail: audit first, then legacy value or a vault reveal. */
async function revealSecret(args: {
  userId: string;
  role: string;
  projectId: string;
  clientAccountId: string | null;
  sectionKey: string | null;
  rowId: string;
  legacyPassword: string | null;
  vaultItemId: string | null;
}): Promise<RevealResult> {
  const limited = limitError(args.userId);
  if (limited) return limited;
  const collectionName = args.vaultItemId ? await clientCollectionFor(args.clientAccountId) : null;
  await recordVaultAudit({
    action: "REVEAL", role: args.role, source: "ui", userId: args.userId, projectId: args.projectId,
    sectionKey: args.sectionKey, rowId: args.rowId, vaultItemId: args.vaultItemId, collectionName,
  });
  if (!args.vaultItemId) {
    return args.legacyPassword ? { ok: true, password: args.legacyPassword } : { ok: false, error: "No password saved" };
  }
  if (!collectionName) return { ok: false, error: "This client's vault collection is missing" };
  try {
    return { ok: true, password: await revealClientPassword(args.vaultItemId, collectionName) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Vault unavailable" };
  }
}

/** Reveal one credential-table row (Client Details → Credentials). Audited, 20/hour. */
export async function revealRowPassword(projectId: string, sectionKey: string, rowId: string): Promise<RevealResult> {
  const userId = await sessionUserId();
  if (!userId) return { ok: false, error: "Unauthorized" };
  if (!CREDENTIAL_SECTIONS.has(sectionKey)) return { ok: false, error: "Not a credential section" };
  let access: { role: string; clientAccountId: string | null };
  try {
    access = await resolveProjectRevealAccess(projectId, userId);
  } catch {
    return { ok: false, error: "Forbidden" };
  }
  const overview = await prisma.projectOverview.findUnique({ where: { projectId }, select: { sectionData: true } });
  let rows: CredRow[] = [];
  try {
    const sd = overview?.sectionData ? (JSON.parse(overview.sectionData) as Record<string, unknown>) : {};
    rows = Array.isArray(sd[sectionKey]) ? (sd[sectionKey] as CredRow[]) : [];
  } catch {
    // unreadable section → treated as not found
  }
  const row = rows.find((r) => r._id === rowId);
  if (!row) return { ok: false, error: "Credential not found" };
  return revealSecret({
    userId, role: access.role, projectId, clientAccountId: access.clientAccountId, sectionKey, rowId,
    legacyPassword: row.password?.trim() ? row.password : null, vaultItemId: row.vaultItemId || null,
  });
}

/** Reveal an OverviewCredential row. Same rules as table rows. */
export async function revealCredentialPassword(credentialId: string): Promise<RevealResult> {
  const userId = await sessionUserId();
  if (!userId) return { ok: false, error: "Unauthorized" };
  const cred = await prisma.overviewCredential.findUnique({
    where: { id: credentialId },
    select: { password: true, vaultItemId: true, overview: { select: { projectId: true } } },
  });
  if (!cred) return { ok: false, error: "Credential not found" };
  let access: { role: string; clientAccountId: string | null };
  try {
    access = await resolveProjectRevealAccess(cred.overview.projectId, userId);
  } catch {
    return { ok: false, error: "Forbidden" };
  }
  return revealSecret({
    userId, role: access.role, projectId: cred.overview.projectId, clientAccountId: access.clientAccountId,
    sectionKey: null, rowId: credentialId, legacyPassword: cred.password, vaultItemId: cred.vaultItemId,
  });
}

// ---------------------------------------------------------------------------
// Move existing plaintext passwords into the vault (ADMIN)
// ---------------------------------------------------------------------------

function legacySections(sd: Record<string, unknown>): { key: string; rows: CredRow[]; legacy: number }[] {
  const out: { key: string; rows: CredRow[]; legacy: number }[] = [];
  for (const key of CREDENTIAL_SECTIONS) {
    const rows = Array.isArray(sd[key]) ? (sd[key] as CredRow[]) : [];
    const legacy = rows.filter((r) => (r.password ?? "").trim() && !r.vaultItemId).length;
    if (legacy) out.push({ key, rows, legacy });
  }
  return out;
}

function parseSectionData(s: string | null): Record<string, unknown> {
  try {
    return s ? (JSON.parse(s) as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function loadOverviews(projectId?: string) {
  return prisma.projectOverview.findMany({
    where: { sectionData: { not: null }, ...(projectId ? { projectId } : {}) },
    select: { projectId: true, sectionData: true, project: { select: { name: true, clientAccountId: true } } },
  });
}

/** How many passwords still live in MagnetOS (not yet in the vault). */
export async function countLegacyPasswords(): Promise<{ projects: number; passwords: number }> {
  await requireAdmin();
  let projects = 0;
  let passwords = 0;
  for (const o of await loadOverviews()) {
    const n = legacySections(parseSectionData(o.sectionData)).reduce((sum, x) => sum + x.legacy, 0);
    if (n) {
      projects += 1;
      passwords += n;
    }
  }
  return { projects, passwords };
}

async function moveOne(o: Awaited<ReturnType<typeof loadOverviews>>[number], userId: string) {
  const sd = parseSectionData(o.sectionData);
  const sections = legacySections(sd);
  if (!sections.length) return { moved: 0, skipped: null as string | null };
  if (!o.project.clientAccountId) return { moved: 0, skipped: "No linked client" };
  let moved = 0;
  for (const s of sections) {
    sd[s.key] = await vaultCredentialRows({
      projectId: o.projectId,
      clientAccountId: o.project.clientAccountId,
      sectionKey: s.key,
      incoming: s.rows,
      existing: s.rows,
      actor: { userId, role: "ADMIN", source: "system" },
    });
    moved += s.legacy;
  }
  await prisma.projectOverview.update({ where: { projectId: o.projectId }, data: { sectionData: JSON.stringify(sd) } });
  return { moved, skipped: null };
}

export async function moveProjectCredentialsToVault(projectId: string): Promise<{ moved: number; skipped: string | null }> {
  const { userId } = await requireAdmin();
  if (!isVaultConfigured()) return { moved: 0, skipped: "Vault is not configured" };
  const [o] = await loadOverviews(projectId);
  let res: { moved: number; skipped: string | null } = { moved: 0, skipped: null };
  try {
    if (o) res = await moveOne(o, userId);
  } catch (e) {
    res = { moved: 0, skipped: e instanceof Error ? e.message : String(e) };
  }
  revalidatePath(`/projects/${projectId}`);
  return res;
}

/** One-time sweep over every project. Sequential (bridge-friendly), idempotent. */
export async function moveAllCredentialsToVault(): Promise<{
  projects: number;
  moved: number;
  skipped: { projectId: string; name: string; reason: string }[];
}> {
  const { userId } = await requireAdmin();
  if (!isVaultConfigured()) {
    return { projects: 0, moved: 0, skipped: [{ projectId: "", name: "", reason: "Vault is not configured" }] };
  }
  let projects = 0;
  let moved = 0;
  const skipped: { projectId: string; name: string; reason: string }[] = [];
  for (const o of await loadOverviews()) {
    try {
      const r = await moveOne(o, userId);
      if (r.skipped) skipped.push({ projectId: o.projectId, name: o.project.name, reason: r.skipped });
      else if (r.moved) {
        projects += 1;
        moved += r.moved;
        revalidatePath(`/projects/${o.projectId}`);
      }
    } catch (e) {
      skipped.push({ projectId: o.projectId, name: o.project.name, reason: e instanceof Error ? e.message : String(e) });
    }
  }
  return { projects, moved, skipped };
}

// ---------------------------------------------------------------------------
// Tools → Vault (team). Company credentials + client logins + audit.
// ---------------------------------------------------------------------------

export type AgencyRow = AgencyItem & { canReveal: boolean; webUrl: string | null };
export type AgencyListResult = { ok: true; rows: AgencyRow[] } | { ok: false; error: string };

/**
 * A client-safe message for a bridge failure. The real error is masked by
 * Next.js in production anyway, so the UI shows this instead of a raw throw.
 */
function bridgeMessage(e: unknown): string {
  if (e instanceof VaultBridgeError && e.code === "NOT_CONFIGURED") return "The vault isn't configured.";
  return "The vault bridge isn't responding right now — it may be restarting. Try again in a moment.";
}

const AGENCY_TTL_MS = 60_000;
let agencyCache: { at: number; items: AgencyItem[] } | null = null;

/** Test-only reset. */
export async function __resetAgencyCache() {
  agencyCache = null;
}

async function agencyItems(): Promise<AgencyItem[]> {
  if (agencyCache && Date.now() - agencyCache.at < AGENCY_TTL_MS) return agencyCache.items;
  const items = await listAgencyItems();
  agencyCache = { at: Date.now(), items };
  return items;
}

/** Agency/Tools → any team role; Agency/Company → admins and managers. */
const canRevealTier = (role: string, collection: string) =>
  collection === AGENCY_COLLECTION.AGENCY_TOOLS ? TEAM_ROLES.has(role) : role === "ADMIN" || role === "MANAGER";

export async function getVaultStatus() {
  const { role } = await requireAdminOrManager();
  return {
    configured: isVaultConfigured(),
    agencyConfigured: isAgencyVaultConfigured(),
    webUrl: vaultWebUrl(),
    role,
  };
}

/**
 * Company + Tools logins. `refresh` (page open / Resync button) first asks the
 * bridge to sync with Vaultwarden so items added in the web vault show up; a
 * failed sync still lists what the bridge already has.
 */
export async function listAgencyCredentials(opts: { refresh?: boolean } = {}): Promise<AgencyListResult> {
  const { role } = await requireAdminOrManager();
  if (!isAgencyVaultConfigured()) return { ok: true, rows: [] };
  if (opts.refresh) {
    agencyCache = null;
    try {
      await syncVault("agency");
    } catch (e) {
      console.warn("[vault] sync before list failed:", e instanceof Error ? e.message : e);
    }
  }
  try {
    const items = await agencyItems();
    return {
      ok: true,
      rows: items.map((i) => ({
        ...i,
        canReveal: canRevealTier(role, i.collection),
        webUrl: role === "ADMIN" ? vaultWebUrl(i.id) : null,
      })),
    };
  } catch (e) {
    // A bridge outage must not surface as an opaque "Server Components render"
    // error — return a clean message the Company tab can show inline.
    console.error("[vault] listAgencyCredentials failed:", e instanceof Error ? e.message : e);
    return { ok: false, error: bridgeMessage(e) };
  }
}

export async function revealAgencyCredential(itemId: string): Promise<RevealResult> {
  const { userId, role } = await requireAdminOrManager();
  let known;
  try {
    known = (await agencyItems()).find((i) => i.id === itemId);
  } catch (e) {
    return { ok: false, error: bridgeMessage(e) };
  }
  if (!known) return { ok: false, error: "Credential not found" };
  if (!canRevealTier(role, known.collection)) return { ok: false, error: "Admins and managers only" };
  const limited = limitError(userId);
  if (limited) return limited;
  await recordVaultAudit({ action: "REVEAL", role, source: "ui", userId, vaultItemId: itemId, collectionName: known.collection });
  try {
    const res = await revealAgencyPassword(itemId);
    // Trust the bridge answer over our cached list.
    if (!canRevealTier(role, res.collection)) return { ok: false, error: "Admins and managers only" };
    return { ok: true, password: res.password };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Vault unavailable" };
  }
}

export type SaveVaultLoginInput = {
  scope: VaultScope;
  clientAccountId?: string;
  name: string;
  url?: string;
  username?: string;
  password: string;
  notes?: string;
};

/** Tools → Vault "Save login". Never overwrites (duplicates are refused). */
export async function saveVaultLogin(
  input: SaveVaultLoginInput
): Promise<{ ok: true; entryId: string } | { ok: false; error: string }> {
  const { userId, role } = await requireAdminOrManager();
  const name = input.name?.trim();
  if (!name || !input.password) return { ok: false, error: "Name and password are required" };
  if (input.scope === "CLIENT" && !input.clientAccountId) return { ok: false, error: "Pick a client" };
  try {
    const collectionName =
      input.scope === "CLIENT"
        ? (await ensureClientVaultCollection(input.clientAccountId!))?.name
        : AGENCY_COLLECTION[input.scope];
    if (!collectionName) return { ok: false, error: "Vault is not configured" };
    const res = await createLogin(
      {
        collectionName,
        name,
        url: input.url?.trim() || null,
        username: input.username?.trim() || null,
        password: input.password,
        notes: input.notes?.trim() || `Added via ${getPlatformBrand().name}`,
      },
      "error"
    );
    const entry = await prisma.vaultEntry.create({
      data: {
        scope: input.scope,
        clientAccountId: input.scope === "CLIENT" ? input.clientAccountId! : null,
        collectionName,
        vaultItemId: res.itemId,
        name,
        url: input.url?.trim() || null,
        username: input.username?.trim() || null,
        createdById: userId,
      },
    });
    await recordVaultAudit({
      action: "CREATE", role, source: "ui", userId, vaultItemId: res.itemId, collectionName, vaultEntryId: entry.id,
    });
    agencyCache = null;
    revalidatePath("/tools/vault");
    return { ok: true, entryId: entry.id };
  } catch (e) {
    if (e instanceof VaultBridgeError && e.status === 409) return { ok: false, error: "Already in the vault" };
    return { ok: false, error: e instanceof Error ? e.message : "Could not save" };
  }
}

export async function listVaultEntries(filter: { clientAccountId?: string; scope?: VaultScope } = {}) {
  await requireAdminOrManager();
  const rows = await prisma.vaultEntry.findMany({
    where: {
      ...(filter.clientAccountId ? { clientAccountId: filter.clientAccountId } : {}),
      ...(filter.scope ? { scope: filter.scope } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 200,
    include: { clientAccount: { select: { businessName: true } } },
  });
  const users = await prisma.user.findMany({
    where: { id: { in: [...new Set(rows.map((r) => r.createdById))] } },
    select: { id: true, name: true, email: true },
  });
  const byId = new Map(users.map((u) => [u.id, u.name ?? u.email]));
  return rows.map(({ clientAccount, ...r }) => ({
    ...r,
    clientName: clientAccount?.businessName ?? null,
    createdByName: byId.get(r.createdById) ?? null,
  }));
}

export async function revealVaultEntry(entryId: string): Promise<RevealResult> {
  const { userId, role } = await requireAdminOrManager();
  const entry = await prisma.vaultEntry.findUnique({ where: { id: entryId } });
  if (!entry) return { ok: false, error: "Credential not found" };
  if (entry.scope !== "CLIENT") return revealAgencyCredential(entry.vaultItemId);
  const limited = limitError(userId);
  if (limited) return limited;
  await recordVaultAudit({
    action: "REVEAL", role, source: "ui", userId, vaultItemId: entry.vaultItemId,
    collectionName: entry.collectionName, vaultEntryId: entry.id,
  });
  try {
    return { ok: true, password: await revealClientPassword(entry.vaultItemId, entry.collectionName) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Vault unavailable" };
  }
}

export async function listVaultAudit() {
  await requireAdmin();
  const rows = await prisma.vaultAudit.findMany({ orderBy: { createdAt: "desc" }, take: 300 });
  const users = await prisma.user.findMany({
    where: { id: { in: [...new Set(rows.map((r) => r.userId).filter((x): x is string => !!x))] } },
    select: { id: true, name: true, email: true },
  });
  const byId = new Map(users.map((u) => [u.id, u.name ?? u.email]));
  return rows.map((r) => ({ ...r, userName: r.userId ? byId.get(r.userId) ?? null : null }));
}

/** Active clients for the Save-login picker. */
export async function listVaultClients() {
  await requireAdminOrManager();
  return prisma.clientAccount.findMany({
    where: { status: "ACTIVE", ...clientScopeWhere(await getAgencyScope()), ...featureClientWhere("tool:vault") },
    select: { id: true, businessName: true },
    orderBy: { businessName: "asc" },
  });
}

/**
 * What the Credentials table needs about the viewer: the Vaultwarden link base
 * (team only — clients never get it) and whether they may run "Move to vault".
 */
export async function getCredentialUiContext(): Promise<{ webUrl: string | null; isAdmin: boolean; configured: boolean }> {
  const userId = await sessionUserId();
  if (!userId) return { webUrl: null, isAdmin: false, configured: false };
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
  const role = user?.role ?? "";
  return {
    webUrl: TEAM_ROLES.has(role) ? vaultWebUrl() : null,
    isAdmin: role === "ADMIN",
    configured: isVaultConfigured(),
  };
}
