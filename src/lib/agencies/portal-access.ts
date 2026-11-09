import prisma from "@/lib/prisma";

/**
 * White-label clients never get portal access from us. When a client is moved
 * to a white-label agency, unlink any portal users already on its project (they
 * may have been invited while it was filed under Magnet). The users themselves
 * are kept, since a person can be a client on other, house projects.
 * Returns how many links were removed.
 */
export async function dropPortalAccessIfWhiteLabel(clientAccountId: string, agencyId: string): Promise<number> {
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { kind: true } });
  if (agency?.kind !== "WHITE_LABEL") return 0;

  const projects = await prisma.project.findMany({
    where: { clientAccountId },
    select: { id: true, clientUsers: { select: { id: true } } },
  });
  let removed = 0;
  for (const p of projects) {
    if (p.clientUsers.length === 0) continue;
    await prisma.project.update({
      where: { id: p.id },
      data: { clientUsers: { disconnect: p.clientUsers.map((u) => ({ id: u.id })) } },
    });
    removed += p.clientUsers.length;
  }
  return removed;
}
