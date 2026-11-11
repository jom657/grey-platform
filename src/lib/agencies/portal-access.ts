import prisma from "@/lib/prisma";

/**
 * White-label clients never get portal access from us. Called wherever a client
 * can become white-label for a project: the client moving to an agency, or a
 * project being linked to an agency's client. The users are kept (a person can
 * be a client on other, house projects), but:
 * - their queued email about these projects is cancelled, and
 * - a portal user left with no project at all is switched off, so they can't
 *   ask for a login code and get an email from us.
 * Returns how many links were removed.
 */
export async function dropPortalAccessIfWhiteLabel(clientAccountId: string, agencyId: string): Promise<number> {
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { kind: true } });
  if (agency?.kind !== "WHITE_LABEL") return 0;

  const projects = await prisma.project.findMany({
    where: { clientAccountId },
    select: { id: true, clientUsers: { select: { id: true } } },
  });
  return dropUsers(projects);
}

/** Same, for one project just linked to a client (Clients page, analytics, onboarding). */
export async function dropPortalAccessForProject(projectId: string): Promise<number> {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      clientUsers: { select: { id: true } },
      clientAccount: { select: { agency: { select: { kind: true } } } },
    },
  });
  if (project?.clientAccount?.agency.kind !== "WHITE_LABEL") return 0;
  return dropUsers([project]);
}

async function dropUsers(projects: { id: string; clientUsers: { id: string }[] }[]): Promise<number> {
  const userIds = new Set<string>();
  const projectIds: string[] = [];
  for (const p of projects) {
    if (p.clientUsers.length === 0) continue;
    await prisma.project.update({
      where: { id: p.id },
      data: { clientUsers: { disconnect: p.clientUsers.map((u) => ({ id: u.id })) } },
    });
    projectIds.push(p.id);
    p.clientUsers.forEach((u) => userIds.add(u.id));
  }
  if (userIds.size === 0) return 0;

  const ids = [...userIds];
  await prisma.emailQueue.updateMany({
    where: { status: "PENDING", userId: { in: ids }, projectId: { in: projectIds } },
    data: { status: "SKIPPED", error: "White label client" },
  });
  await prisma.user.updateMany({
    where: { id: { in: ids }, role: "CLIENT", clientOf: { none: {} } },
    data: { isActive: false },
  });
  return projects.reduce((n, p) => n + p.clientUsers.length, 0);
}
