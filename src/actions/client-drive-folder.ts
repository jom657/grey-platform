"use server";

// A project's client Drive folder (drive.file): whether its agency's Drive login
// can see it, and "Create platform folder", which builds the platform's own
// folder tree and relinks the project and client to it. Team roles only.
import { revalidatePath } from "next/cache";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { ensureClientDriveTree, projectDriveStatus, type ProjectDriveStatus } from "@/lib/provisioning/drive-tree";

export async function getProjectDriveStatus(projectId: string): Promise<ProjectDriveStatus | null> {
  try {
    await requireAdminOrManager();
  } catch {
    return null;
  }
  if (typeof projectId !== "string" || !projectId) return null;
  return projectDriveStatus(projectId);
}

export async function createPlatformDriveFolder(
  projectId: string,
): Promise<{ ok: true; folderId: string; url: string; warnings: string[] } | { ok: false; error: string }> {
  try {
    await requireAdminOrManager();
  } catch {
    return { ok: false, error: "Not allowed" };
  }
  if (typeof projectId !== "string" || !projectId) return { ok: false, error: "Project not found" };
  const r = await ensureClientDriveTree(projectId, { relink: true });
  if (!r.ok) return { ok: false, error: r.error };
  revalidatePath(`/projects/${projectId}`);
  revalidatePath(`/projects/${projectId}/settings`);
  return { ok: true, folderId: r.folderId, url: r.url, warnings: r.warnings };
}
