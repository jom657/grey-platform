import type { ServiceCode } from "@prisma/client";
import prisma from "@/lib/prisma";
import { createSubproject } from "@/lib/subprojects/create";
import { ensureClientDriveTree } from "./drive-tree";
import { withKeyedLock } from "./lock";

export interface ProvisionSummary {
  boardsCreated: number;
  drivesCopied: number;
  skipped: string[];
  errors: string[];
}

/**
 * Provision a project's not-yet-provisioned service packages: create boards from
 * each package's mapped templates (deduped by name across packages + existing
 * subprojects) and make sure the client's platform Drive folder tree exists
 * (`ensureClientDriveTree`, drive-layout.ts; hand-made Drive templates are no
 * longer copied: drive.file can't read them). Stamps provisionedAt once
 * processed. Never throws — collects errors in the summary.
 */
export async function provisionProject(
  projectId: string,
  opts?: { codes?: ServiceCode[] },
): Promise<ProvisionSummary> {
  // Serialize all provisioning for this project so concurrent triggers (the
  // per-section auto-run + the completion sweep, or a manual "set up boards
  // now") can't race the board-name dedup and create duplicate boards.
  return withKeyedLock(`provision:${projectId}`, () => provisionProjectInner(projectId, opts));
}

async function provisionProjectInner(
  projectId: string,
  opts?: { codes?: ServiceCode[] },
): Promise<ProvisionSummary> {
  const summary: ProvisionSummary = { boardsCreated: 0, drivesCopied: 0, skipped: [], errors: [] };

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true, googleDriveFolderId: true, clientAccountId: true },
  });
  if (!project) {
    summary.errors.push("project not found");
    return summary;
  }
  // Services are client-owned; INTERNAL projects (no client) have nothing to
  // provision.
  if (!project.clientAccountId) return summary;

  const services = await prisma.clientService.findMany({
    where: {
      clientAccountId: project.clientAccountId,
      provisionedAt: null,
      ...(opts?.codes && opts.codes.length > 0 ? { code: { in: opts.codes } } : {}),
    },
    select: { id: true, code: true, packageKey: true },
  });
  if (services.length === 0) return summary;

  const configs = await prisma.servicePackageConfig.findMany();
  const configByKey = new Map(configs.map((c) => [`${c.code}:${c.packageKey}`, c]));

  // Existing board names (lowercased) for cross-run dedup.
  const existing = await prisma.subproject.findMany({
    where: { projectId },
    select: { name: true },
  });
  const seenNames = new Set(existing.map((s) => s.name.toLowerCase()));

  // Ordered, deduped union of template ids across the packages being provisioned.
  const orderedTemplateIds: string[] = [];
  for (const svc of services) {
    const cfg = svc.packageKey ? configByKey.get(`${svc.code}:${svc.packageKey}`) : undefined;
    for (const t of cfg?.templateIds ?? []) {
      if (!orderedTemplateIds.includes(t)) orderedTemplateIds.push(t);
    }
  }

  const templates = orderedTemplateIds.length
    ? await prisma.projectTemplate.findMany({
        where: { id: { in: orderedTemplateIds } },
        select: { id: true, name: true },
      })
    : [];
  const tplById = new Map(templates.map((t) => [t.id, t]));

  // Create boards. Track which template ids ended with a board present — created
  // now OR already existing (name-deduped) — so a service is only marked done
  // when every one of its boards exists. A missing template or a failed create
  // leaves that board pending.
  const boardDoneByTid = new Map<string, boolean>();
  for (const tid of orderedTemplateIds) {
    const tpl = tplById.get(tid);
    if (!tpl) {
      summary.errors.push(`template ${tid} not found`);
      boardDoneByTid.set(tid, false);
      continue;
    }
    if (seenNames.has(tpl.name.toLowerCase())) {
      summary.skipped.push(`board "${tpl.name}" exists`);
      boardDoneByTid.set(tid, true); // already present — satisfied, no duplicate
      continue;
    }
    try {
      await createSubproject({ projectId, name: tpl.name, templateId: tid });
      seenNames.add(tpl.name.toLowerCase());
      summary.boardsCreated += 1;
      boardDoneByTid.set(tid, true);
    } catch (e) {
      summary.errors.push(`board "${tpl.name}": ${(e as Error).message}`);
      boardDoneByTid.set(tid, false);
    }
  }

  // The client's Drive folder tree, built by the platform (idempotent: a re-run
  // finds every folder by id or name). A Drive API error leaves the services
  // pending so a later run finishes it. A refusal (no Drive login, OUTBOUND_MODE,
  // or an existing hand-made folder the login can't see) doesn't hold the
  // boards back: retrying wouldn't change it, and the project's Drive panel
  // offers "Create platform folder".
  let driveOk = true;
  try {
    const tree = await ensureClientDriveTree(projectId);
    if (tree.ok) {
      if (tree.created > 0) summary.drivesCopied += 1;
      else summary.skipped.push("Drive folders already there");
      for (const w of tree.warnings) summary.errors.push(`drive sharing: ${w}`);
    } else if (tree.reason === "error" || tree.reason === "not_found") {
      summary.errors.push(`drive folders: ${tree.error}`);
      driveOk = false;
    } else {
      summary.skipped.push(`Drive folders not created: ${tree.error}`);
    }
  } catch (e) {
    summary.errors.push(`drive folders: ${(e as Error).message}`);
    driveOk = false;
  }

  // Stamp provisionedAt only for services whose work is fully complete: every
  // mapped board exists AND the Drive tree didn't hit an error. An incomplete
  // service is left unprovisioned so a later run — auto or the manual "Set up
  // boards now" button — finishes it. Board-name + folder-name dedup guarantee
  // that finishing never duplicates what already landed.
  const now = new Date();
  for (const svc of services) {
    const cfg = svc.packageKey ? configByKey.get(`${svc.code}:${svc.packageKey}`) : undefined;
    const boardsOk = (cfg?.templateIds ?? []).every((tid) => boardDoneByTid.get(tid) === true);
    if (boardsOk && driveOk) {
      await prisma.clientService.update({ where: { id: svc.id }, data: { provisionedAt: now } });
    } else {
      summary.skipped.push(
        `service ${svc.code}:${svc.packageKey ?? "(no-tier)"} left pending — retry to finish`,
      );
    }
  }
  return summary;
}
