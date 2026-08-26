import type { ServiceCode } from "@prisma/client";
import prisma from "@/lib/prisma";
import { createSubproject } from "@/lib/subprojects/create";
import { copyDriveFolderTreeIfAbsent } from "@/lib/google-drive";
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
 * subprojects) and copy each package's Drive template into the project folder.
 * Stamps ProjectService.provisionedAt once processed. Never throws — collects
 * per-package errors in the summary.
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

  // Copy Drive templates (idempotent: a folder already named after the source
  // under the project folder is left as-is, so re-runs never duplicate it).
  // Track per-source success so a service with a Drive template is only marked
  // done once its template is actually present.
  const driveDoneBySrc = new Map<string, boolean>();
  if (project.googleDriveFolderId) {
    for (const svc of services) {
      const cfg = svc.packageKey ? configByKey.get(`${svc.code}:${svc.packageKey}`) : undefined;
      const src = cfg?.driveTemplateFolderId;
      if (!src || driveDoneBySrc.has(src)) continue;
      try {
        const r = await copyDriveFolderTreeIfAbsent(src, project.googleDriveFolderId);
        if (r?.alreadyExisted) {
          summary.skipped.push(`drive "${src}" already copied`);
          driveDoneBySrc.set(src, true);
        } else if (r) {
          summary.drivesCopied += 1;
          driveDoneBySrc.set(src, true);
        } else {
          // Drive integration not configured on the server — nothing to copy.
          driveDoneBySrc.set(src, false);
        }
      } catch (e) {
        summary.errors.push(`drive copy ${src}: ${(e as Error).message}`);
        driveDoneBySrc.set(src, false);
      }
    }
  } else {
    // No destination yet — any service with a Drive template stays pending so a
    // later run finishes the copy once the project's Drive folder is set.
    summary.skipped.push("no project Drive folder — skipped Drive copy");
  }

  // Stamp provisionedAt only for services whose work is fully complete: every
  // mapped board exists AND its Drive template is copied (or it has none). An
  // incomplete service (missing Drive folder, an errored/absent board) is left
  // unprovisioned so a later run — auto or the manual "Set up boards now"
  // button — finishes it. Board-name + Drive-name dedup guarantee that
  // finishing never duplicates what already landed.
  const now = new Date();
  for (const svc of services) {
    const cfg = svc.packageKey ? configByKey.get(`${svc.code}:${svc.packageKey}`) : undefined;
    const boardsOk = (cfg?.templateIds ?? []).every((tid) => boardDoneByTid.get(tid) === true);
    const src = cfg?.driveTemplateFolderId;
    const driveOk = !src ? true : driveDoneBySrc.get(src) === true;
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
