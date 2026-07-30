"use server";

import { ServiceCode } from "@prisma/client";
import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { extractFolderIdFromUrl } from "@/lib/google-drive";
import { getPackages } from "@/lib/onboarding/catalog";
import { loadCatalog } from "@/lib/onboarding/load-catalog";

const ALL_CODES = new Set<string>(Object.values(ServiceCode));

/**
 * Read every service-package provisioning config, keyed "CODE:packageKey".
 * Team-only. Missing packages simply have no key in the returned map.
 */
export async function listServicePackageConfigs(): Promise<
  Record<string, { templateIds: string[]; driveTemplateFolderId: string | null }>
> {
  await requireAdminOrManager();
  const rows = await prisma.servicePackageConfig.findMany();
  const out: Record<string, { templateIds: string[]; driveTemplateFolderId: string | null }> = {};
  for (const r of rows) {
    out[`${r.code}:${r.packageKey}`] = {
      templateIds: r.templateIds,
      driveTemplateFolderId: r.driveTemplateFolderId,
    };
  }
  return out;
}

/**
 * Create or update the provisioning config for one package. Validates the code
 * + package against the catalog, parses the Drive URL to a folder id, and
 * upserts on (code, packageKey). Team-only.
 */
export async function upsertServicePackageConfig(input: {
  code: string;
  packageKey: string;
  templateIds: string[];
  driveTemplateUrl: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  await requireAdminOrManager();

  const code = input.code.trim().toUpperCase();
  if (!ALL_CODES.has(code)) return { ok: false, error: "Unknown service code" };
  const sc = code as ServiceCode;
  const catalog = await loadCatalog();
  if (!getPackages(catalog, sc).some((p) => p.key === input.packageKey)) {
    return { ok: false, error: "Unknown package" };
  }

  const templateIds = (input.templateIds ?? []).filter((t) => typeof t === "string" && t);
  const driveTemplateFolderId = input.driveTemplateUrl
    ? extractFolderIdFromUrl(input.driveTemplateUrl.trim())
    : null;

  await prisma.servicePackageConfig.upsert({
    where: { code_packageKey: { code: sc, packageKey: input.packageKey } },
    create: { code: sc, packageKey: input.packageKey, templateIds, driveTemplateFolderId },
    update: { templateIds, driveTemplateFolderId },
  });

  revalidatePath("/templates");
  return { ok: true };
}

/**
 * Remove a package's provisioning config. Team-only. No-op if it doesn't exist.
 */
export async function deleteServicePackageConfig(input: {
  code: string;
  packageKey: string;
}): Promise<{ ok: boolean; error?: string }> {
  await requireAdminOrManager();

  const code = input.code.trim().toUpperCase();
  if (!ALL_CODES.has(code)) return { ok: false, error: "Unknown service code" };

  await prisma.servicePackageConfig.deleteMany({
    where: { code: code as ServiceCode, packageKey: input.packageKey },
  });

  revalidatePath("/templates");
  return { ok: true };
}
