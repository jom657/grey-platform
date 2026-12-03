import { HOUSE_AGENCY_ID } from "@/lib/agencies/constants";
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { releasePortalUsersOnClientChange, snapshotProjectClients } from "@/lib/agencies/portal-access";
import { enqueueVaultCollection } from "@/lib/vault/queue";
import { isMagnetConfigured } from "@/lib/magnet/db";
import { listAllClients, type MagnetClientRow } from "@/lib/magnet/clients-admin";
import {
  buildClientDedupKey,
  normalizeClientEmail,
} from "@/lib/onboarding/services";
import { buildClientAccountData, parseFrontPage } from "./upsert";

export interface ReconcileEntry {
  projectId?: string;
  projectName?: string;
  magnetClientId?: number;
  businessName: string;
  note?: string;
}

export interface ReconcileReport {
  dryRun: boolean;
  magnetConfigured: boolean;
  projectsTotal: number;
  alreadyLinked: number;
  created: ReconcileEntry[];
  linkedToExistingAccount: ReconcileEntry[];
  ambiguous: ReconcileEntry[];
  conflicts: ReconcileEntry[];
  unmatchedMagnet: ReconcileEntry[];
  unlinkedClientsCreated: ReconcileEntry[];
  errors: { ref: string; message: string }[];
}

function nameKey(s: string | null | undefined): string {
  return (s ?? "").trim().toLowerCase();
}

/**
 * One-time backfill: create canonical ClientAccount records from existing
 * Projects + the external magnet `clients` table, and link each project.
 *
 * Idempotent — projects that already have `clientAccountId`, and magnet rows
 * that already own a ClientAccount, are skipped. Run with `{ dryRun: true }`
 * first and inspect the report before committing writes.
 */
export async function reconcileClientAccounts(
  { dryRun = true }: { dryRun?: boolean } = {}
): Promise<ReconcileReport> {
  const report: ReconcileReport = {
    dryRun,
    magnetConfigured: isMagnetConfigured(),
    projectsTotal: 0,
    alreadyLinked: 0,
    created: [],
    linkedToExistingAccount: [],
    ambiguous: [],
    conflicts: [],
    unmatchedMagnet: [],
    unlinkedClientsCreated: [],
    errors: [],
  };

  // Existing hub records → dedup on magnetClientId.
  const existingAccounts = await prisma.clientAccount.findMany({
    select: { id: true, magnetClientId: true, businessName: true, agencyId: true },
  });
  const accountByMagnetId = new Map<number, { id: string; businessName: string; agencyId: string }>();
  for (const a of existingAccounts) {
    if (a.magnetClientId != null)
      accountByMagnetId.set(a.magnetClientId, { id: a.id, businessName: a.businessName, agencyId: a.agencyId });
  }

  // Magnet portfolio → lookup by id + by business name.
  const magnetRows: MagnetClientRow[] = report.magnetConfigured
    ? await listAllClients()
    : [];
  const magnetById = new Map<number, MagnetClientRow>();
  const magnetByName = new Map<string, MagnetClientRow[]>();
  for (const r of magnetRows) {
    magnetById.set(r.id, r);
    const key = nameKey(r.business_name);
    if (!key) continue;
    const bucket = magnetByName.get(key);
    if (bucket) bucket.push(r);
    else magnetByName.set(key, [r]);
  }

  const usedMagnetIds = new Set<number>(accountByMagnetId.keys());

  const projects = await prisma.project.findMany({
    select: {
      id: true,
      name: true,
      clientEmail: true,
      magnetClientId: true,
      clientAccountId: true,
      overview: { select: { sectionData: true } },
    },
  });
  report.projectsTotal = projects.length;

  // Which hub records are already owned by a project (clientAccountId is 1:1).
  const takenAccountIds = new Set<string>();
  for (const p of projects) if (p.clientAccountId) takenAccountIds.add(p.clientAccountId);

  for (const project of projects) {
    try {
      if (project.clientAccountId) {
        report.alreadyLinked++;
        continue;
      }

      // Resolve the magnet row for this project.
      let magnetRow: MagnetClientRow | null = null;
      if (project.magnetClientId != null && magnetById.has(project.magnetClientId)) {
        magnetRow = magnetById.get(project.magnetClientId)!;
      } else {
        const matches = magnetByName.get(nameKey(project.name)) ?? [];
        if (matches.length === 1) {
          magnetRow = matches[0];
        } else if (matches.length > 1) {
          report.ambiguous.push({
            projectId: project.id,
            projectName: project.name,
            businessName: project.name,
            note: `${matches.length} magnet clients share this name (ids: ${matches
              .map((m) => m.id)
              .join(", ")}) — link manually`,
          });
          continue;
        }
      }

      // A magnet row already owning a ClientAccount → link the project to it
      // rather than creating a duplicate (unexpected under 1:1, but safe).
      if (magnetRow && accountByMagnetId.has(magnetRow.id)) {
        const acct = accountByMagnetId.get(magnetRow.id)!;
        // The account is already owned by another project — a duplicate
        // project for the same magnet business. 1:1 forbids a second link;
        // flag for manual review (merge/retire the dupe) instead of erroring.
        if (takenAccountIds.has(acct.id)) {
          report.conflicts.push({
            projectId: project.id,
            projectName: project.name,
            magnetClientId: magnetRow.id,
            businessName: acct.businessName,
            note: `magnet client #${magnetRow.id} is already linked to another project ("${acct.businessName}") — merge or retire the duplicate, then link manually`,
          });
          continue;
        }
        if (!dryRun) {
          await prisma.$transaction(async (tx) => {
            const before = await snapshotProjectClients([project.id], tx);
            await tx.project.update({
              where: { id: project.id },
              // The project takes its client's agency (composite FK).
              data: { clientAccountId: acct.id, agencyId: acct.agencyId, magnetClientId: magnetRow.id },
            });
            await releasePortalUsersOnClientChange(before, tx);
          });
        }
        takenAccountIds.add(acct.id);
        report.linkedToExistingAccount.push({
          projectId: project.id,
          projectName: project.name,
          magnetClientId: magnetRow.id,
          businessName: acct.businessName,
        });
        continue;
      }

      const frontPage = parseFrontPage(project.overview?.sectionData ?? null);
      const data = buildClientAccountData(
        {
          projectName: project.name,
          clientEmail: project.clientEmail,
          frontPage,
          magnetRow,
        },
        { forCreate: true }
      ) as Prisma.ClientAccountUncheckedCreateInput;

      if (!dryRun) {
        const account = await prisma.clientAccount.create({ data: { ...data, agencyId: HOUSE_AGENCY_ID } });
        void enqueueVaultCollection(account.id);
        await prisma.project.update({
          where: { id: project.id },
          data: {
            clientAccountId: account.id,
            agencyId: account.agencyId,
            ...(account.magnetClientId != null
              ? { magnetClientId: account.magnetClientId }
              : {}),
          },
        });
        if (magnetRow)
          accountByMagnetId.set(magnetRow.id, {
            id: account.id,
            businessName: data.businessName,
            agencyId: account.agencyId,
          });
        takenAccountIds.add(account.id);
      }
      if (magnetRow) usedMagnetIds.add(magnetRow.id);

      const entry: ReconcileEntry = {
        projectId: project.id,
        projectName: project.name,
        magnetClientId: magnetRow?.id,
        businessName: data.businessName,
      };
      report.created.push(entry);
      if (!magnetRow) report.unmatchedMagnet.push(entry);
    } catch (e) {
      report.errors.push({
        ref: `project:${project.id}`,
        message: e instanceof Error ? e.message : String(e),
      });
    }
  }

  // Magnet clients with no project → create unlinked hub records so the
  // Clients page shows the full portfolio.
  for (const r of magnetRows) {
    if (usedMagnetIds.has(r.id)) continue;
    try {
      const businessName =
        (r.business_name ?? r.client_name ?? `Client ${r.id}`).trim() ||
        `Client ${r.id}`;
      const data = buildClientAccountData(
        { projectName: businessName, clientEmail: null, frontPage: {}, magnetRow: r },
        { forCreate: true }
      ) as Prisma.ClientAccountUncheckedCreateInput;
      if (!dryRun) {
        const account = await prisma.clientAccount.create({ data: { ...data, agencyId: HOUSE_AGENCY_ID } });
        void enqueueVaultCollection(account.id);
        accountByMagnetId.set(r.id, { id: account.id, businessName, agencyId: account.agencyId });
      }
      usedMagnetIds.add(r.id);
      report.unlinkedClientsCreated.push({
        magnetClientId: r.id,
        businessName,
      });
    } catch (e) {
      report.errors.push({
        ref: `magnet:${r.id}`,
        message: e instanceof Error ? e.message : String(e),
      });
    }
  }

  return report;
}

export interface ReclassifyReport {
  dryRun: boolean;
  projectsTotal: number;
  markedInternal: { projectId: string; name: string; hubDeleted: boolean }[];
  clientProjects: number;
  dedupKeysSet: number;
  errors: { ref: string; message: string }[];
}

/**
 * Mark an EXPLICIT list of projects as INTERNAL and backfill
 * ClientAccount.dedupKey.
 *
 * Only the project ids in `internalProjectIds` are flipped to INTERNAL — for
 * those, any ClientAccount created by the earlier hub backfill is removed
 * (cascading its ClientService rows) and the project is unlinked. Everything
 * else stays CLIENT. An explicit list is used (not a heuristic) because real
 * clients frequently lack contact data and would be misclassified.
 *
 * Also stamps `dedupKey = <normEmail>::<normBusinessName>` on client accounts
 * that lack one. Idempotent. Run with `{ dryRun: true }` first.
 */
export async function reclassifyProjectKinds(
  {
    dryRun = true,
    internalProjectIds = [],
  }: { dryRun?: boolean; internalProjectIds?: string[] } = {}
): Promise<ReclassifyReport> {
  const report: ReclassifyReport = {
    dryRun,
    projectsTotal: 0,
    markedInternal: [],
    clientProjects: 0,
    dedupKeysSet: 0,
    errors: [],
  };

  const internalSet = new Set(internalProjectIds);
  const projects = await prisma.project.findMany({
    select: { id: true, name: true, clientAccountId: true },
  });
  report.projectsTotal = projects.length;

  for (const p of projects) {
    if (!internalSet.has(p.id)) {
      report.clientProjects++;
      continue;
    }
    try {
      if (!dryRun) {
        // One transaction: unlink first (the project FK restricts deleting a
        // client that still has one; the project keeps its agency), then delete
        // the hub record, which cascades its ClientService rows.
        const clientAccountId = p.clientAccountId;
        await prisma.$transaction(async (tx) => {
          const before = await snapshotProjectClients([p.id], tx);
          await tx.project.update({
            where: { id: p.id },
            data: { kind: "INTERNAL", clientAccountId: null, magnetClientId: null },
          });
          await releasePortalUsersOnClientChange(before, tx);
          if (clientAccountId) await tx.clientAccount.delete({ where: { id: clientAccountId } });
        });
      }
      report.markedInternal.push({
        projectId: p.id,
        name: p.name,
        hubDeleted: !!p.clientAccountId,
      });
    } catch (e) {
      report.errors.push({
        ref: `project:${p.id}`,
        message: e instanceof Error ? e.message : String(e),
      });
    }
  }

  // Warn if any requested id didn't match a project.
  for (const id of internalProjectIds) {
    if (!projects.some((p) => p.id === id)) {
      report.errors.push({ ref: `project:${id}`, message: "id not found" });
    }
  }

  // Backfill dedupKey on client accounts that don't have one.
  const accounts = await prisma.clientAccount.findMany({
    select: { id: true, businessName: true, contactEmail: true, dedupKey: true },
  });
  for (const a of accounts) {
    if (a.dedupKey) continue;
    const key = buildClientDedupKey(
      normalizeClientEmail(a.contactEmail),
      a.businessName
    );
    if (!key) continue;
    try {
      if (!dryRun) {
        await prisma.clientAccount.update({
          where: { id: a.id },
          data: { dedupKey: key },
        });
      }
      report.dedupKeysSet++;
    } catch (e) {
      // Unique collision (two accounts, same contact+business) — leave for
      // manual review rather than failing the whole pass.
      report.errors.push({
        ref: `account:${a.id}`,
        message: e instanceof Error ? e.message : String(e),
      });
    }
  }

  return report;
}

export function formatReclassifyReport(r: ReclassifyReport): string {
  const lines: string[] = [];
  lines.push(`=== Project kind reclassification (${r.dryRun ? "DRY RUN" : "APPLIED"}) ===`);
  lines.push(`projects total: ${r.projectsTotal}`);
  lines.push(`client projects: ${r.clientProjects}`);
  lines.push(`marked INTERNAL: ${r.markedInternal.length} (hub records removed: ${r.markedInternal.filter((m) => m.hubDeleted).length})`);
  lines.push(`dedupKeys set: ${r.dedupKeysSet}`);
  lines.push(`errors: ${r.errors.length}`);
  if (r.markedInternal.length) {
    lines.push(`\n-- Marked INTERNAL --`);
    for (const m of r.markedInternal) lines.push(`  • ${m.name} (${m.projectId})`);
  }
  if (r.errors.length) {
    lines.push(`\n-- Errors --`);
    for (const e of r.errors) lines.push(`  • ${e.ref}: ${e.message}`);
  }
  return lines.join("\n");
}

/** Compact console summary of a reconcile report. */
export function formatReconcileReport(r: ReconcileReport): string {
  const lines: string[] = [];
  lines.push(`=== ClientAccount reconciliation (${r.dryRun ? "DRY RUN" : "APPLIED"}) ===`);
  lines.push(`magnet configured: ${r.magnetConfigured}`);
  lines.push(`projects total: ${r.projectsTotal}`);
  lines.push(`already linked: ${r.alreadyLinked}`);
  lines.push(`created + linked: ${r.created.length}  (of which no magnet match: ${r.unmatchedMagnet.length})`);
  lines.push(`linked to existing account: ${r.linkedToExistingAccount.length}`);
  lines.push(`unlinked magnet clients created: ${r.unlinkedClientsCreated.length}`);
  lines.push(`ambiguous (manual review): ${r.ambiguous.length}`);
  lines.push(`conflicts — dupe project, same client (manual review): ${r.conflicts.length}`);
  lines.push(`errors: ${r.errors.length}`);
  if (r.conflicts.length) {
    lines.push(`\n-- Conflicts (duplicate project → same magnet client) --`);
    for (const c of r.conflicts)
      lines.push(`  • ${c.projectName} (${c.projectId}): ${c.note}`);
  }
  if (r.ambiguous.length) {
    lines.push(`\n-- Ambiguous --`);
    for (const a of r.ambiguous) lines.push(`  • ${a.projectName}: ${a.note}`);
  }
  if (r.unmatchedMagnet.length) {
    lines.push(`\n-- Created without a magnet match --`);
    for (const a of r.unmatchedMagnet) lines.push(`  • ${a.projectName} (${a.projectId})`);
  }
  if (r.errors.length) {
    lines.push(`\n-- Errors --`);
    for (const e of r.errors) lines.push(`  • ${e.ref}: ${e.message}`);
  }
  return lines.join("\n");
}
