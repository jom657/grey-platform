import type { ServiceCode } from "@prisma/client";
import prisma from "@/lib/prisma";
import { createSubproject } from "@/lib/subprojects/create";
import { copyDriveFolderTree } from "@/lib/google-drive";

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

  // Create boards.
  for (const tid of orderedTemplateIds) {
    const tpl = tplById.get(tid);
    if (!tpl) {
      summary.errors.push(`template ${tid} not found`);
      continue;
    }
    if (seenNames.has(tpl.name.toLowerCase())) {
      summary.skipped.push(`board "${tpl.name}" exists`);
      continue;
    }
    try {
      await createSubproject({ projectId, name: tpl.name, templateId: tid });
      seenNames.add(tpl.name.toLowerCase());
      summary.boardsCreated += 1;
    } catch (e) {
      summary.errors.push(`board "${tpl.name}": ${(e as Error).message}`);
    }
  }

  // Copy Drive templates (once per distinct source folder).
  if (project.googleDriveFolderId) {
    const seenDrive = new Set<string>();
    for (const svc of services) {
      const cfg = svc.packageKey ? configByKey.get(`${svc.code}:${svc.packageKey}`) : undefined;
      const src = cfg?.driveTemplateFolderId;
      if (!src || seenDrive.has(src)) continue;
      seenDrive.add(src);
      try {
        const r = await copyDriveFolderTree(src, project.googleDriveFolderId);
        if (r) summary.drivesCopied += 1;
      } catch (e) {
        summary.errors.push(`drive copy ${src}: ${(e as Error).message}`);
      }
    }
  } else {
    summary.skipped.push("no project Drive folder — skipped Drive copy");
  }

  // Stamp provisionedAt on every service we processed.
  const now = new Date();
  for (const svc of services) {
    await prisma.clientService.update({ where: { id: svc.id }, data: { provisionedAt: now } });
  }
  return summary;
}
