import prisma from "@/lib/prisma";
import type { AgencySummary } from "./constants";

const AGENCY_SELECT = { id: true, kind: true, name: true, brandName: true } as const;

export async function getAgencyForClient(clientAccountId: string): Promise<AgencySummary> {
  const client = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { agency: { select: AGENCY_SELECT } },
  });
  if (!client) throw new Error("Client not found");
  return client.agency;
}

/** Does this task's project belong to a white-label client? */
export async function isWhiteLabelTask(taskId: string): Promise<boolean> {
  const task = await prisma.task.findUnique({
    where: { id: taskId },
    select: {
      column: {
        select: {
          project: {
            select: { clientAccount: { select: { agency: { select: { kind: true } } } } },
          },
        },
      },
    },
  });
  return task?.column?.project?.clientAccount?.agency.kind === "WHITE_LABEL";
}

/**
 * The project's own agency (Project.agencyId): its client's, kept equal by the
 * database, or the one a client-less project was created under.
 */
export async function getAgencyForProject(projectId: string): Promise<AgencySummary> {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { agency: { select: AGENCY_SELECT } },
  });
  if (!project) throw new Error("Project not found");
  return project.agency;
}
