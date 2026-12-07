// The agency's view of a client's project: every sub-project of the client's one project is shared
// with the agency (shared client projects design). Always through tenantDb(agencyId), and every
// lookup requires the project to belong to a client, so a house project with no client is never
// reachable from the portal.
import { Prisma } from "@prisma/client";
import { tenantDb } from "@/lib/tenant/db";
import { AgencyTaskNotFound, DEFAULT_COLUMNS, DEFAULT_COLUMN_COLOR, type AgencyBoard, type AgencyColumn } from "./board";
import { systemKindOf as systemOf, type SystemKind } from "@/lib/projects/structure";
import { buildSubprojectSummaries, startOfTodayUtc, type SubprojectSummary } from "@/lib/projects/subproject-summary";

export type { SystemKind };
export type PortalSubproject = { id: string; name: string; position: number; showOnReport: boolean; system: SystemKind };
export type ClientProject = { projectId: string | null; subprojects: PortalSubproject[] };

/** The name of the sub-project made for a client with no project yet. */
export const FIRST_SUBPROJECT_NAME = "Agency tasks";
const VIRTUAL_SUBPROJECT: PortalSubproject = { id: "virtual", name: FIRST_SUBPROJECT_NAME, position: 0, showOnReport: true, system: null };
/** Only projects linked to a client are the agency's to see (never a house project). */
const CLIENT_PROJECT = { clientAccountId: { not: null } } as const;
const SUB_SELECT = { id: true, name: true, position: true, showOnReport: true, isClientRequests: true, isEmailTasks: true, isMeetingNotes: true } as const;

function isUniqueClash(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}

async function assertOwnClient(agencyId: string, clientAccountId: string): Promise<void> {
  const own = await tenantDb(agencyId).clientAccount.findFirst({ where: { id: clientAccountId }, select: { id: true } });
  if (!own) throw new AgencyTaskNotFound();
}

/** The client's project and its sub-projects (position order). With no project, or none yet, one virtual "Agency tasks". */
export async function loadClientProject(agencyId: string, clientAccountId: string): Promise<ClientProject> {
  await assertOwnClient(agencyId, clientAccountId);
  const db = tenantDb(agencyId);
  const project = await db.project.findFirst({ where: { clientAccountId }, select: { id: true } });
  if (!project) return { projectId: null, subprojects: [VIRTUAL_SUBPROJECT] };
  const subs = await db.subproject.findMany({
    where: { projectId: project.id },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    select: SUB_SELECT,
  });
  if (!subs.length) return { projectId: project.id, subprojects: [VIRTUAL_SUBPROJECT] };
  return {
    projectId: project.id,
    subprojects: subs.map((s) => ({ id: s.id, name: s.name, position: s.position, showOnReport: s.showOnReport, system: systemOf(s) })),
  };
}

type Ensured = { projectId: string; firstSubprojectId: string };

async function firstSubproject(agencyId: string, projectId: string): Promise<string | null> {
  const sub = await tenantDb(agencyId).subproject.findFirst({
    where: { projectId },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    select: { id: true },
  });
  return sub?.id ?? null;
}

async function findEnsured(agencyId: string, clientAccountId: string): Promise<Ensured | null> {
  const project = await tenantDb(agencyId).project.findFirst({ where: { clientAccountId }, select: { id: true } });
  if (!project) return null;
  const first = await firstSubproject(agencyId, project.id);
  return first ? { projectId: project.id, firstSubprojectId: first } : null;
}

async function readOrCreate(agencyId: string, clientAccountId: string, userId: string): Promise<Ensured> {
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

  const existing = await firstSubproject(agencyId, projectId);
  if (existing) return { projectId, firstSubprojectId: existing };

  // Sub-project and columns land together or not at all.
  const firstSubprojectId = await db.$transaction(async (tx) => {
    // Lock the project row so two parallel first writes make one sub-project: the second waits
    // here, then sees the first one's sub-project below.
    await tx.project.updateMany({ where: { id: projectId }, data: { updatedAt: new Date() } });
    const already = await tx.subproject.findFirst({ where: { projectId }, orderBy: [{ position: "asc" }, { createdAt: "asc" }], select: { id: true } });
    if (already) return already.id;
    const sub = await tx.subproject.create({
      data: { name: FIRST_SUBPROJECT_NAME, projectId, position: 0, showOnReport: true },
      select: { id: true },
    });
    await tx.column.createMany({
      data: DEFAULT_COLUMNS.map((c, position) => ({ name: c.name, isDone: c.isDone, position, projectId, subprojectId: sub.id })),
    });
    return sub.id;
  });
  return { projectId, firstSubprojectId };
}

/**
 * Finds or creates the client's project, and its first sub-project "Agency tasks" (To do, Doing,
 * Done; on the client report) when the project has none. Safe to call in parallel. Called on the
 * agency's first write, never on viewing.
 */
export async function ensureClientProject(agencyId: string, clientAccountId: string, userId: string): Promise<Ensured> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await readOrCreate(agencyId, clientAccountId, userId);
    } catch (e) {
      if (!isUniqueClash(e)) throw e;
      // Another call created the project or the sub-project first: read what it made, or go round again.
      const found = await findEnsured(agencyId, clientAccountId);
      if (found) return found;
      if (attempt >= 3) throw e;
    }
  }
}

function virtualColumns(): AgencyColumn[] {
  return DEFAULT_COLUMNS.map((c, i) => ({ id: `virtual:${i}`, name: c.name, position: i, isDone: c.isDone, color: DEFAULT_COLUMN_COLOR, tasks: [] }));
}

/**
 * The overview's figures for each of the client's sub-projects: tasks per column and open overdue
 * tasks. With no project yet, the virtual "Agency tasks" with its three empty columns.
 */
export async function loadSubprojectSummaries(agencyId: string, project: ClientProject): Promise<SubprojectSummary[]> {
  if (!project.projectId) {
    return project.subprojects.map((s) => ({
      id: s.id,
      name: s.name,
      overdue: 0,
      columns: virtualColumns().map((c) => ({ id: c.id, name: c.name, color: c.color, isDone: c.isDone, count: 0 })),
    }));
  }
  const db = tenantDb(agencyId);
  const projectId = project.projectId;
  const [columns, counts, overdue] = await Promise.all([
    db.column.findMany({ where: { projectId }, select: { id: true, name: true, color: true, isDone: true, position: true, subprojectId: true } }),
    db.task.groupBy({ by: ["columnId"], where: { projectId }, _count: { _all: true } }),
    db.task.groupBy({
      by: ["columnId"],
      where: { projectId, completedAt: null, dueDate: { lt: startOfTodayUtc() } },
      _count: { _all: true },
    }),
  ]);
  return buildSubprojectSummaries(
    project.subprojects,
    columns,
    new Map(counts.map((c) => [c.columnId, c._count._all])),
    new Map(overdue.map((c) => [c.columnId, c._count._all])),
  );
}

/** One sub-project's board as the portal shows it. "virtual" gives three virtual columns and writes nothing. */
export async function loadSubprojectBoard(agencyId: string, subprojectId: string, clientAccountId: string): Promise<AgencyBoard> {
  await assertOwnClient(agencyId, clientAccountId);
  if (subprojectId === "virtual") return { projectId: null, subprojectId: null, columns: virtualColumns() };
  const db = tenantDb(agencyId);
  const sub = await db.subproject.findFirst({
    where: { id: subprojectId, project: { clientAccountId } },
    select: { id: true, projectId: true },
  });
  if (!sub) throw new AgencyTaskNotFound();
  const [columns, tasks] = await Promise.all([
    db.column.findMany({ where: { subprojectId: sub.id }, orderBy: { position: "asc" }, select: { id: true, name: true, position: true, isDone: true, color: true } }),
    db.task.findMany({
      where: { subprojectId: sub.id },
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
    projectId: sub.projectId,
    subprojectId: sub.id,
    columns: columns.map((col) => ({
      ...col,
      tasks: tasks
        .filter((t) => t.columnId === col.id)
        .map((t) => ({ ...t, commentCount: commentCount.get(t.id) ?? 0, linkCount: linkCount.get(t.id) ?? 0, onReport: !hiddenIds.has(t.id) })),
    })),
  };
}

type Place = { clientAccountId: string; projectId: string; subprojectId: string };

/** The task's place, only when it sits in a sub-project of one of this agency's client projects. */
export async function assertProjectTask(agencyId: string, taskId: string): Promise<Place> {
  const task = await tenantDb(agencyId).task.findFirst({
    where: { id: taskId, project: CLIENT_PROJECT },
    select: { projectId: true, subprojectId: true, project: { select: { clientAccountId: true } } },
  });
  if (!task || !task.project.clientAccountId) throw new AgencyTaskNotFound();
  return { clientAccountId: task.project.clientAccountId, projectId: task.projectId, subprojectId: task.subprojectId };
}

/** The column's place, only when it sits in a sub-project of one of this agency's client projects. */
export async function assertProjectColumn(agencyId: string, columnId: string): Promise<Place> {
  const col = await tenantDb(agencyId).column.findFirst({
    where: { id: columnId, project: CLIENT_PROJECT },
    select: { projectId: true, subprojectId: true, project: { select: { clientAccountId: true } } },
  });
  if (!col || !col.project.clientAccountId) throw new AgencyTaskNotFound();
  return { clientAccountId: col.project.clientAccountId, projectId: col.projectId, subprojectId: col.subprojectId };
}

/** The sub-project's place, only when it belongs to one of this agency's client projects. */
export async function assertProjectSubproject(
  agencyId: string,
  subprojectId: string,
): Promise<{ clientAccountId: string; projectId: string; system: SystemKind }> {
  const sub = await tenantDb(agencyId).subproject.findFirst({
    where: { id: subprojectId, project: CLIENT_PROJECT },
    select: { projectId: true, isClientRequests: true, isEmailTasks: true, isMeetingNotes: true, project: { select: { clientAccountId: true } } },
  });
  if (!sub || !sub.project.clientAccountId) throw new AgencyTaskNotFound();
  return { clientAccountId: sub.project.clientAccountId, projectId: sub.projectId, system: systemOf(sub) };
}
