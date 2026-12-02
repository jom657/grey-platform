// Portal access follows the client (E2 review ruling). When a project's
// clientAccountId changes (linked to another client, re-linked, or unlinked),
// the previous client's portal users lose access to that project: nothing
// carries over to the new client, whichever agency either is in. Their queued
// email about the project is skipped, and a CLIENT user left with no project is
// switched off so it can't ask for a sign-in code.
import prisma from "@/lib/prisma";

export type ProjectClientSnapshot = Map<string, string | null>;

/** Each project's current client, taken before a write that may change it. */
export async function snapshotProjectClients(projectIds: string[]): Promise<ProjectClientSnapshot> {
  const ids = [...new Set(projectIds.filter(Boolean))];
  if (ids.length === 0) return new Map();
  const rows = await prisma.project.findMany({ where: { id: { in: ids } }, select: { id: true, clientAccountId: true } });
  return new Map(rows.map((r) => [r.id, r.clientAccountId]));
}

/** Projects holding a client right now (to snapshot before unlinking it). */
export async function projectIdsOfClient(clientAccountId: string): Promise<string[]> {
  const rows = await prisma.project.findMany({ where: { clientAccountId }, select: { id: true } });
  return rows.map((r) => r.id);
}

/**
 * After the write: every project whose client changed since `before` drops
 * its portal users. Returns how many links were removed.
 */
export async function releasePortalUsersOnClientChange(before: ProjectClientSnapshot): Promise<number> {
  if (before.size === 0) return 0;
  const now = await prisma.project.findMany({
    where: { id: { in: [...before.keys()] } },
    select: { id: true, clientAccountId: true, clientUsers: { select: { id: true } } },
  });
  let removed = 0;
  const userIds = new Set<string>();
  const changed: string[] = [];
  for (const p of now) {
    if (before.get(p.id) === p.clientAccountId || p.clientUsers.length === 0) continue;
    await prisma.project.update({
      where: { id: p.id },
      data: { clientUsers: { disconnect: p.clientUsers.map((u) => ({ id: u.id })) } },
    });
    changed.push(p.id);
    removed += p.clientUsers.length;
    p.clientUsers.forEach((u) => userIds.add(u.id));
  }
  if (userIds.size === 0) return 0;
  const ids = [...userIds];
  await prisma.emailQueue.updateMany({
    where: { status: "PENDING", userId: { in: ids }, projectId: { in: changed } },
    data: { status: "SKIPPED", error: "Project moved to another client" },
  });
  await prisma.user.updateMany({
    where: { id: { in: ids }, role: "CLIENT", clientOf: { none: {} } },
    data: { isActive: false },
  });
  return removed;
}
