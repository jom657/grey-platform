import { revalidatePath } from "next/cache";
import type { ProjectStatus } from "@prisma/client";
import prisma from "@/lib/prisma";
import { applyClientAccountPatch } from "@/lib/clients/update";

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
  const before = await prisma.project.findUnique({
    where: { id: projectId },
    select: { status: true, clientAccountId: true },
  });
  const project = await prisma.project.update({
    where: { id: projectId },
    data: {
      status,
      // Record when completed; clear when un-completing
      endedAt: status === "COMPLETED" ? new Date() : null,
    },
    select: { id: true, name: true, status: true, endedAt: true },
  });
  if (before?.clientAccountId && before.status !== status) {
    await syncClientStatusFromProjects(before.clientAccountId, status === "CANCELED");
    try {
      revalidatePath("/analytics/clients");
    } catch {
      // Outside a request scope.
    }
  }
  try {
    revalidatePath("/projects");
    revalidatePath(`/projects/${projectId}`);
  } catch {
    // Outside a request scope — nothing to revalidate.
  }
  return project;
}

/**
 * Mirror a project's cancel/restore onto its client: the client is cancelled
 * (ARCHIVED) once every one of its projects is CANCELED, and reactivated as
 * soon as any project is restored. Doesn't cascade back to the other projects.
 */
async function syncClientStatusFromProjects(clientAccountId: string, cancelled: boolean) {
  const client = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { status: true },
  });
  if (!client) return;
  if (cancelled) {
    if (client.status === "ARCHIVED") return;
    const open = await prisma.project.count({
      where: { clientAccountId, status: { not: "CANCELED" } },
    });
    if (open > 0) return;
    await applyClientAccountPatch(clientAccountId, { status: "ARCHIVED" }, { cascadeProjects: false });
  } else if (client.status === "ARCHIVED") {
    await applyClientAccountPatch(clientAccountId, { status: "ACTIVE" }, { cascadeProjects: false });
  }
}
