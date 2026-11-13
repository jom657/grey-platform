import prisma from "@/lib/prisma";

/**
 * What may happen in a client's WhatsApp group. A white-label group uses the
 * agency owner's own number, so anything sent there reads as if the owner wrote
 * it: only automatic lead messages go out for now (sendAgencyLeadMessage), and
 * messages there don't create tasks, because the agency's staff use that number.
 */

/** The owning agency's id when this project is white label, else null. */
export async function whiteLabelAgencyId(projectId: string): Promise<string | null> {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { clientAccount: { select: { agency: { select: { id: true, kind: true } } } } },
  });
  const agency = project?.clientAccount?.agency;
  return agency?.kind === "WHITE_LABEL" ? agency.id : null;
}

export async function groupAllowsManualSend(projectId: string): Promise<boolean> {
  return (await whiteLabelAgencyId(projectId)) === null;
}

export const WHITE_LABEL_READ_ONLY = "This group uses the agency's number, so it's read only";
