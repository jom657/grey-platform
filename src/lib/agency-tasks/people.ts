// The one agency-tasks file that reads User through the unscoped client. Each function proves
// ownership through tenantDb (assertProjectTask or a tenant read scoped to client projects) first, and selects
// only id, name, image.
import prisma from "@/lib/prisma";
import { tenantDb } from "@/lib/tenant/db";
import { AgencyTaskNotFound } from "./board";
import { assertProjectTask } from "./project";

/** Only tasks in projects linked to a client are the agency's (never a house project). */
const CLIENT_PROJECT = { clientAccountId: { not: null } } as const;

export type Person = { id: string; name: string | null; image: string | null };
const PERSON = { id: true, name: true, image: true } as const;

export async function listAssignableStaff(agencyId: string): Promise<Person[]> {
  if (!agencyId) return [];
  return prisma.user.findMany({ where: { role: "AGENCY", agencyId, isActive: true }, orderBy: { name: "asc" }, select: PERSON });
}

export async function peopleForTasks(agencyId: string, taskIds: string[]): Promise<Record<string, (Person & { fromAgency: boolean })[]>> {
  const out: Record<string, (Person & { fromAgency: boolean })[]> = {};
  if (!taskIds.length) return out;
  const owned = await tenantDb(agencyId).task.findMany({ where: { id: { in: taskIds }, project: CLIENT_PROJECT }, select: { id: true } });
  const ids = owned.map((t) => t.id);
  if (!ids.length) return out;
  const tasks = await prisma.task.findMany({
    where: { id: { in: ids } },
    select: { id: true, assignees: { select: { ...PERSON, role: true, agencyId: true } } },
  });
  for (const t of tasks) {
    out[t.id] = t.assignees.map((u) => ({ id: u.id, name: u.name, image: u.image, fromAgency: u.role === "AGENCY" && u.agencyId === agencyId }));
  }
  return out;
}

export async function commentAuthors(agencyId: string, commentIds: string[]): Promise<Record<string, Person>> {
  const out: Record<string, Person> = {};
  if (!commentIds.length) return out;
  const owned = await tenantDb(agencyId).comment.findMany({
    where: { id: { in: commentIds }, task: { project: CLIENT_PROJECT } },
    select: { id: true, authorId: true },
  });
  if (!owned.length) return out;
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(owned.map((c) => c.authorId))] } }, select: PERSON });
  const byId = new Map(users.map((u) => [u.id, u]));
  for (const c of owned) {
    const u = byId.get(c.authorId);
    if (u) out[c.id] = u;
  }
  return out;
}

export async function setAgencyTaskAssignees(agencyId: string, taskId: string, userIds: string[]): Promise<void> {
  await assertProjectTask(agencyId, taskId);
  const wanted = [...new Set(userIds)];
  const current = await prisma.task.findUniqueOrThrow({ where: { id: taskId }, select: { assignees: { select: { id: true, role: true, agencyId: true } } } });
  const isOwnAgency = (u: { role: string; agencyId: string | null }) => u.role === "AGENCY" && u.agencyId === agencyId;
  // Already-assigned users of this agency stay selectable even when deactivated;
  // anyone new must be an active AGENCY user of this agency.
  const already = new Set(current.assignees.filter(isOwnAgency).map((u) => u.id));
  const added = wanted.filter((id) => !already.has(id));
  if (added.length) {
    const ok = await prisma.user.count({ where: { id: { in: added }, role: "AGENCY", agencyId, isActive: true } });
    if (ok !== added.length) throw new AgencyTaskNotFound();
  }
  // Team users on the task stay; agency users of this agency follow the request.
  const keep = current.assignees.filter((u) => !isOwnAgency(u)).map((u) => u.id);
  await prisma.task.update({ where: { id: taskId }, data: { assignees: { set: [...new Set([...keep, ...wanted])].map((id) => ({ id })) } } });
}
