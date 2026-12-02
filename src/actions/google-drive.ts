"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import {
  extractFolderIdFromUrl,
  validateFolderId,
  isDriveConfigured,
} from "@/lib/google-drive";

interface ActionResult {
  success: boolean;
  error?: string;
  folderName?: string;
}

async function isAdmin(): Promise<boolean> {
  const session = await auth();
  if (!session?.user) return false;
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  return user?.role === "ADMIN";
}

async function canManageProject(projectId: string): Promise<boolean> {
  const session = await auth();
  if (!session?.user) return false;

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (user?.role === "ADMIN") return true;

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { ownerId: true },
  });
  if (!project) return false;
  return project.ownerId === session.user.id || user?.role === "MANAGER";
}

/**
 * Check if Google Drive integration is configured
 */
export async function checkDriveConfigured(): Promise<boolean> {
  return isDriveConfigured();
}

/**
 * Validate a Google Drive folder URL (any authenticated user)
 */
export async function validateDriveFolder(url: string): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user) return { success: false, error: "Unauthorized" };

  if (!(await isDriveConfigured())) {
    return { success: false, error: "Google Drive is not configured" };
  }

  const folderId = extractFolderIdFromUrl(url);
  if (!folderId) {
    return { success: false, error: "Invalid folder URL format" };
  }

  const result = await validateFolderId(folderId);
  if (!result.valid) {
    return { success: false, error: result.error };
  }

  return { success: true, folderName: result.name };
}

/**
 * Update a project's Google Drive folder (admin or project owner/manager)
 */
export async function updateProjectDriveFolder(
  projectId: string,
  folderUrl: string
): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user) return { success: false, error: "Unauthorized" };

  if (!(await canManageProject(projectId))) {
    return { success: false, error: "Access required" };
  }

  if (!(await isDriveConfigured())) {
    return { success: false, error: "Google Drive is not configured" };
  }

  const folderId = extractFolderIdFromUrl(folderUrl);
  if (!folderId) return { success: false, error: "Invalid folder URL format" };

  const validation = await validateFolderId(folderId);
  if (!validation.valid) return { success: false, error: validation.error };

  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) return { success: false, error: "Project not found" };

  await prisma.project.update({
    where: { id: projectId },
    data: { googleDriveFolderId: folderId },
  });

  revalidatePath("/admin/settings");
  revalidatePath(`/projects/${projectId}`);
  revalidatePath(`/projects/${projectId}/settings`);

  return { success: true, folderName: validation.name };
}

/**
 * Remove a project's Google Drive folder (admin or project owner/manager)
 */
export async function removeProjectDriveFolder(
  projectId: string
): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user) return { success: false, error: "Unauthorized" };

  if (!(await canManageProject(projectId))) {
    return { success: false, error: "Access required" };
  }

  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) return { success: false, error: "Project not found" };

  await prisma.project.update({
    where: { id: projectId },
    data: { googleDriveFolderId: null },
  });

  revalidatePath("/admin/settings");
  revalidatePath(`/projects/${projectId}`);
  revalidatePath(`/projects/${projectId}/settings`);

  return { success: true };
}

/**
 * Get a project's current Drive folder ID (project member, owner, manager, or admin)
 */
export async function getProjectDriveFolder(projectId: string): Promise<string | null> {
  const session = await auth();
  if (!session?.user) return null;

  const project = await prisma.project.findFirst({
    where: {
      id: projectId,
      OR: [
        { ownerId: session.user.id },
        { members: { some: { id: session.user.id } } },
      ],
    },
    select: { googleDriveFolderId: true },
  });

  // Admins bypass membership check
  if (!project) {
    const admin = await isAdmin();
    if (!admin) return null;
    const p = await prisma.project.findUnique({
      where: { id: projectId },
      select: { googleDriveFolderId: true },
    });
    return p?.googleDriveFolderId ?? null;
  }

  return project.googleDriveFolderId;
}

/**
 * Get all projects with their Drive folder settings (admin only)
 */
export async function getProjectsWithDriveSettings(): Promise<
  { id: string; name: string; googleDriveFolderId: string | null }[]
> {
  const session = await auth();
  if (!session?.user) return [];
  if (!(await isAdmin())) return [];

  return prisma.project.findMany({
    select: { id: true, name: true, googleDriveFolderId: true },
    orderBy: { name: "asc" },
  });
}

// ---- General Drive (system-level, for comment images) ----

/**
 * Get the system-level General Drive folder ID
 */
export async function getGeneralDriveFolderId(): Promise<string | null> {
  const settings = await prisma.systemSettings.findUnique({
    where: { id: "singleton" },
    select: { generalDriveFolderId: true },
  });
  return settings?.generalDriveFolderId ?? null;
}

/**
 * Admin-only: set the General Drive folder
 */
export async function updateGeneralDriveFolder(folderUrl: string): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user) return { success: false, error: "Unauthorized" };
  if (!(await isAdmin())) return { success: false, error: "Admin access required" };

  if (!(await isDriveConfigured())) {
    return { success: false, error: "Google Drive is not configured" };
  }

  const folderId = extractFolderIdFromUrl(folderUrl);
  if (!folderId) return { success: false, error: "Invalid folder URL format" };

  const validation = await validateFolderId(folderId);
  if (!validation.valid) return { success: false, error: validation.error };

  await prisma.systemSettings.upsert({
    where: { id: "singleton" },
    create: { id: "singleton", generalDriveFolderId: folderId },
    update: { generalDriveFolderId: folderId },
  });

  revalidatePath("/admin/settings");
  return { success: true, folderName: validation.name };
}

/**
 * Admin-only: clear the General Drive folder
 */
export async function removeGeneralDriveFolder(): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user) return { success: false, error: "Unauthorized" };
  if (!(await isAdmin())) return { success: false, error: "Admin access required" };

  await prisma.systemSettings.upsert({
    where: { id: "singleton" },
    create: { id: "singleton", generalDriveFolderId: null },
    update: { generalDriveFolderId: null },
  });

  revalidatePath("/admin/settings");
  return { success: true };
}
