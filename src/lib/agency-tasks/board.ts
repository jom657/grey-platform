// The agency's per-client task board: one project per client (the team's own when it exists),
// one "Tasks" subproject flagged isAgencyBoard. Always through tenantDb(agencyId); the portal
// can reach only tasks and columns on that flagged subproject of its own client's project.
import { Prisma, type Priority } from "@prisma/client";
import { tenantDb } from "@/lib/tenant/db";

export const DEFAULT_COLUMNS: readonly { name: "To do" | "Doing" | "Done"; isDone: boolean }[] = [
  { name: "To do", isDone: false },
  { name: "Doing", isDone: false },
  { name: "Done", isDone: true },
];

export class AgencyTaskNotFound extends Error {
  constructor() {
    super("Task not found");
    this.name = "AgencyTaskNotFound";
  }
}

export type AgencyTaskRow = {
  id: string;
  title: string;
  description: string | null;
  priority: Priority;
  dueDate: Date | null;
  position: number;
  columnId: string;
  completedAt: Date | null;
  commentCount: number;
  linkCount: number;
  onReport: boolean;
};
export type AgencyColumn = { id: string; name: string; position: number; isDone: boolean; tasks: AgencyTaskRow[] };
export type AgencyBoard = { projectId: string | null; subprojectId: string | null; columns: AgencyColumn[] };
type Ids = { projectId: string; subprojectId: string };

function isUniqueClash(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}

/** The agency board of a client, or null when none exists yet (or the client isn't this agency's). */
export async function findAgencyBoard(agencyId: string, clientAccountId: string): Promise<Ids | null> {
  const sub = await tenantDb(agencyId).subproject.findFirst({
    where: { isAgencyBoard: true, project: { clientAccountId } },
    select: { id: true, projectId: true },
  });
  return sub ? { projectId: sub.projectId, subprojectId: sub.id } : null;
}

async function readOrCreate(agencyId: string, clientAccountId: string, userId: string): Promise<Ids> {
  const db = tenantDb(agencyId);
  const client = await db.clientAccount.findFirst({ where: { id: clientAccountId }, select: { id: true, businessName: true } });
  if (!client) throw new AgencyTaskNotFound();

  let project = await db.project.findFirst({ where: { clientAccountId }, select: { id: true } });
  if (!project) {
    project = await db.project.create({
      data: { name: client.businessName, kind: "CLIENT", status: "IN_PROGRESS", agencyId, clientAccountId, ownerId: userId },
      select: { id: true },
    });
  }
  const projectId = project.id;

  const existing = await db.subproject.findFirst({ where: { projectId, isAgencyBoard: true }, select: { id: true } });
  if (existing) return { projectId, subprojectId: existing.id };

  // Board and columns land together or not at all.
  const subprojectId = await db.$transaction(async (tx) => {
    // After the team's own tabs, so they don't reorder.
    const last = await tx.subproject.aggregate({ where: { projectId }, _max: { position: true } });
    const sub = await tx.subproject.create({ data: { name: "Tasks", projectId, isAgencyBoard: true, position: (last._max.position ?? -1) + 1 }, select: { id: true } });
    await tx.column.createMany({
      data: DEFAULT_COLUMNS.map((c, position) => ({ name: c.name, isDone: c.isDone, position, projectId, subprojectId: sub.id })),
    });
    return sub.id;
  });
  return { projectId, subprojectId };
}

/** Finds or creates the client's project and its "Tasks" board with To do, Doing, Done. Safe to call in parallel. */
export async function ensureAgencyBoard(agencyId: string, clientAccountId: string, userId: string): Promise<Ids> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await readOrCreate(agencyId, clientAccountId, userId);
    } catch (e) {
      if (!isUniqueClash(e)) throw e;
      // Another call created the project or the board first: read what it made, or go round again.
      const found = await findAgencyBoard(agencyId, clientAccountId);
      if (found) return found;
      if (attempt >= 3) throw e;
    }
  }
}

function virtualColumns(): AgencyColumn[] {
  return DEFAULT_COLUMNS.map((c, i) => ({ id: `virtual:${i}`, name: c.name, position: i, isDone: c.isDone, tasks: [] }));
}

/** The board as the portal shows it. With no board yet, three virtual columns and nothing written. */
export async function loadAgencyBoard(agencyId: string, clientAccountId: string): Promise<AgencyBoard> {
  const own = await tenantDb(agencyId).clientAccount.findFirst({ where: { id: clientAccountId }, select: { id: true } });
  if (!own) throw new AgencyTaskNotFound();
  const found = await findAgencyBoard(agencyId, clientAccountId);
  if (!found) return { projectId: null, subprojectId: null, columns: virtualColumns() };
  const db = tenantDb(agencyId);
  const [columns, tasks] = await Promise.all([
    db.column.findMany({ where: { subprojectId: found.subprojectId }, orderBy: { position: "asc" }, select: { id: true, name: true, position: true, isDone: true } }),
    db.task.findMany({
      where: { subprojectId: found.subprojectId },
      orderBy: { position: "asc" },
      select: { id: true, title: true, description: true, priority: true, dueDate: true, position: true, columnId: true, completedAt: true },
    }),
  ]);
  const ids = tasks.map((t) => t.id);
  const [comments, links, hidden] = ids.length
    ? await Promise.all([
        db.comment.groupBy({ by: ["taskId"], where: { taskId: { in: ids } }, _count: { _all: true } }),
        db.taskLink.groupBy({ by: ["taskId"], where: { taskId: { in: ids } }, _count: { _all: true } }),
        db.clientWorkHidden.findMany({ where: { clientAccountId, kind: "TASK", refId: { in: ids } }, select: { refId: true } }),
      ])
    : [[], [], []];
  const commentCount = new Map(comments.map((c) => [c.taskId, c._count._all]));
  const linkCount = new Map(links.map((c) => [c.taskId, c._count._all]));
  const hiddenIds = new Set(hidden.map((h) => h.refId));
  return {
    projectId: found.projectId,
    subprojectId: found.subprojectId,
    columns: columns.map((col) => ({
      ...col,
      tasks: tasks
        .filter((t) => t.columnId === col.id)
        .map((t) => ({ ...t, commentCount: commentCount.get(t.id) ?? 0, linkCount: linkCount.get(t.id) ?? 0, onReport: !hiddenIds.has(t.id) })),
    })),
  };
}

/** The task's place, only when it sits on an agency board of this agency's project. */
export async function assertAgencyBoardTask(agencyId: string, taskId: string) {
  const task = await tenantDb(agencyId).task.findFirst({
    where: { id: taskId, subproject: { isAgencyBoard: true } },
    select: { id: true, projectId: true, subprojectId: true, columnId: true, project: { select: { clientAccountId: true } } },
  });
  if (!task || !task.project.clientAccountId) throw new AgencyTaskNotFound();
  return { taskId: task.id, projectId: task.projectId, subprojectId: task.subprojectId, clientAccountId: task.project.clientAccountId, columnId: task.columnId };
}

/** The column's place, only when it sits on an agency board of this agency's project. */
export async function assertAgencyBoardColumn(agencyId: string, columnId: string) {
  const col = await tenantDb(agencyId).column.findFirst({
    where: { id: columnId, subproject: { isAgencyBoard: true } },
    select: { id: true, projectId: true, subprojectId: true, project: { select: { clientAccountId: true } } },
  });
  if (!col || !col.project.clientAccountId) throw new AgencyTaskNotFound();
  return { columnId: col.id, projectId: col.projectId, subprojectId: col.subprojectId, clientAccountId: col.project.clientAccountId };
}
