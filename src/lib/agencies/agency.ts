import prisma from "@/lib/prisma";
import { HOUSE_AGENCY_ID, type AgencySummary } from "./constants";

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

/** A project with no client (INTERNAL work) belongs to the house agency. */
export async function getAgencyForProject(projectId: string): Promise<AgencySummary> {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { clientAccount: { select: { agency: { select: AGENCY_SELECT } } } },
  });
  if (!project) throw new Error("Project not found");
  if (project.clientAccount) return project.clientAccount.agency;
  return prisma.agency.findUniqueOrThrow({
    where: { id: HOUSE_AGENCY_ID },
    select: AGENCY_SELECT,
  });
}
