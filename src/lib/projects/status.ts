import { revalidatePath } from "next/cache";
import type { ProjectStatus } from "@prisma/client";
import prisma from "@/lib/prisma";

export const PROJECT_STATUSES = ["ONBOARDING", "IN_PROGRESS", "IN_REVIEW", "COMPLETED", "CANCELED"] as const;

export function isProjectStatus(status: string): status is ProjectStatus {
  return (PROJECT_STATUSES as readonly string[]).includes(status);
}

/**
 * Shared status write for the Projects UI (`updateProjectStatus`) and the MCP
 * `set_project_status` tool. Callers do their own auth. Stamps `endedAt` on
 * COMPLETED and clears it otherwise.
 */
export async function setProjectStatus(projectId: string, status: ProjectStatus) {
  const project = await prisma.project.update({
    where: { id: projectId },
    data: {
      status,
      // Record when completed; clear when un-completing
      endedAt: status === "COMPLETED" ? new Date() : null,
    },
    select: { id: true, name: true, status: true, endedAt: true },
  });
  try {
    revalidatePath("/projects");
    revalidatePath(`/projects/${projectId}`);
  } catch {
    // Outside a request scope — nothing to revalidate.
  }
  return project;
}
