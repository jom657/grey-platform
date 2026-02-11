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

/**
 * Check if the current user is an admin
 */
async function isAdmin(): Promise<boolean> {
  const session = await auth();
  if (!session?.user) return false;

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });

  return user?.role === "ADMIN";
}

/**
 * Check if Google Drive integration is configured
 */
export async function checkDriveConfigured(): Promise<boolean> {
  return isDriveConfigured();
}

/**
 * Validate a Google Drive folder URL
 */
export async function validateDriveFolder(
  url: string
): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user) {
    return { success: false, error: "Unauthorized" };
  }

  if (!(await isAdmin())) {
    return { success: false, error: "Admin access required" };
  }

  if (!isDriveConfigured()) {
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
 * Update a project's Google Drive folder
 */
export async function updateProjectDriveFolder(
  projectId: string,
  folderUrl: string
): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user) {
    return { success: false, error: "Unauthorized" };
  }

  if (!(await isAdmin())) {
    return { success: false, error: "Admin access required" };
  }

  if (!isDriveConfigured()) {
    return { success: false, error: "Google Drive is not configured" };
  }

  // Extract folder ID from URL
  const folderId = extractFolderIdFromUrl(folderUrl);
  if (!folderId) {
    return { success: false, error: "Invalid folder URL format" };
  }

  // Validate the folder exists and is accessible
  const validation = await validateFolderId(folderId);
  if (!validation.valid) {
    return { success: false, error: validation.error };
  }

  // Check if project exists
  const project = await prisma.project.findUnique({
    where: { id: projectId },
  });

  if (!project) {
    return { success: false, error: "Project not found" };
  }

  // Update the project with the folder ID
  await prisma.project.update({
    where: { id: projectId },
    data: { googleDriveFolderId: folderId },
  });

  revalidatePath("/admin/settings");
  revalidatePath(`/projects/${projectId}`);

  return { success: true, folderName: validation.name };
}

/**
 * Remove a project's Google Drive folder configuration
 */
export async function removeProjectDriveFolder(
  projectId: string
): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user) {
    return { success: false, error: "Unauthorized" };
  }

  if (!(await isAdmin())) {
    return { success: false, error: "Admin access required" };
  }

  // Check if project exists
  const project = await prisma.project.findUnique({
    where: { id: projectId },
  });

  if (!project) {
    return { success: false, error: "Project not found" };
  }

  // Remove the folder ID
  await prisma.project.update({
    where: { id: projectId },
    data: { googleDriveFolderId: null },
  });

  revalidatePath("/admin/settings");
  revalidatePath(`/projects/${projectId}`);

  return { success: true };
}

/**
 * Get all projects with their Drive folder settings (admin only)
 */
export async function getProjectsWithDriveSettings(): Promise<
  {
    id: string;
    name: string;
    googleDriveFolderId: string | null;
  }[]
> {
  const session = await auth();
  if (!session?.user) return [];

  if (!(await isAdmin())) return [];

  const projects = await prisma.project.findMany({
    select: {
      id: true,
      name: true,
      googleDriveFolderId: true,
    },
    orderBy: { name: "asc" },
  });

  return projects;
}
