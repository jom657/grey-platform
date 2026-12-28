// Writes and the cross-client list for agency tasks. Everything goes through tenantDb(agencyId)
// and the client-project asserts, so a foreign id (or a house project's) is always AgencyTaskNotFound.
import type { Priority } from "@prisma/client";
import { tenantDb } from "@/lib/tenant/db";
import { normalizeWorkUrl } from "@/lib/reports/work-items";
import { ActivityTypes } from "@/lib/activity-types";
import { AgencyTaskNotFound, type AgencyTaskRow } from "./board";
import { assertProjectColumn, assertProjectSubproject, assertProjectTask, ensureClientProject } from "./project";

/** Only tasks in projects linked to a client are the agency's (never a house project). */
const CLIENT_PROJECT = { clientAccountId: { not: null } } as const;

/** A user-readable validation failure: safe to show as-is. Anything else is an internal error. */
export class AgencyTaskInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AgencyTaskInputError";
  }
}

const TITLE_MAX = 200;
const TEXT_MAX = 5000;
const VIRTUAL_RE = /^virtual:([0-2])$/;

function cleanTitle(title: string): string {
  const t = typeof title === "string" ? title.trim() : "";
  if (!t) throw new AgencyTaskInputError("Give the task a title");
  if (t.length > TITLE_MAX) throw new AgencyTaskInputError("Titles can be at most 200 characters");
  return t;
}

async function log(
  agencyId: string,
  p: { projectId: string; subprojectId: string; taskId: string | null; userId: string; type: string; metadata: Record<string, unknown> },
) {
  try {
    await tenantDb(agencyId).activityLog.create({ data: { ...p, metadata: JSON.stringify(p.metadata) } });
  } catch {
    // Activity logging never breaks the write (same as the team's logActivity).
  }
}

/** The client's real column behind a column id or a virtual one (the board is made on this first write). */
async function resolveColumn(agencyId: string, clientAccountId: string, columnRef: string, userId: string) {
  const db = tenantDb(agencyId);
  let columnId = columnRef;
  const v = VIRTUAL_RE.exec(columnRef);
  if (v) {
    // A virtual column: the client has no project (or no sub-project) yet, so make it on this first write.
    const { firstSubprojectId } = await ensureClientProject(agencyId, clientAccountId, userId);
    const cols = await db.column.findMany({ where: { subprojectId: firstSubprojectId }, orderBy: { position: "asc" }, select: { id: true } });
    const col = cols[Number(v[1])];
    if (!col) throw new AgencyTaskNotFound();
    columnId = col.id;
  }
  const col = await assertProjectColumn(agencyId, columnId);
  if (col.clientAccountId !== clientAccountId) throw new AgencyTaskNotFound();
  const column = await db.column.findFirst({ where: { id: columnId }, select: { name: true } });
  return { columnId, col, columnName: column?.name ?? "" };
}

export type BulkTaskInput = { title: string; description?: string; priority?: Priority; dueDate?: Date };

/** What makes two tasks "the same" for a bulk add: title (any case) and due day. */
function taskKey(title: string, dueDate: Date | null | undefined): string {
  return `${title.trim().toLowerCase()}|${dueDate ? dueDate.toISOString().slice(0, 10) : ""}`;
}

/** Trims and checks a whole list before anything is written; throws AgencyTaskInputError naming the row. */
export function cleanBulkTasks(items: BulkTaskInput[]): BulkTaskInput[] {
  return items.map((item, i) => {
    let title: string;
    try {
      title = cleanTitle(item.title);
    } catch (e) {
      throw new AgencyTaskInputError(`Task ${i + 1}: ${(e as Error).message}`);
    }
    const description = item.description?.trim() || undefined;
    if (description && description.length > TEXT_MAX) throw new AgencyTaskInputError(`Task ${i + 1}: Descriptions can be at most 5,000 characters`);
    return { title, ...(description ? { description } : {}), ...(item.priority ? { priority: item.priority } : {}), ...(item.dueDate ? { dueDate: item.dueDate } : {}) };
  });
}

/**
 * Adds a list of tasks to one client's column in a few queries. A task whose title and due day match
 * an open task of that client (or an earlier row of the list) is skipped, so running a list again adds
 * nothing twice. `items` must come from cleanBulkTasks.
 */
export async function createAgencyTasks(
  agencyId: string,
  clientAccountId: string,
  columnRef: string,
  items: BulkTaskInput[],
  userId: string,
): Promise<{ created: number; skipped: number }> {
  const db = tenantDb(agencyId);
  const { columnId, col, columnName } = await resolveColumn(agencyId, clientAccountId, columnRef, userId);
  const open = await db.task.findMany({ where: { projectId: col.projectId, completedAt: null }, select: { title: true, dueDate: true } });
  const seen = new Set(open.map((t) => taskKey(t.title, t.dueDate)));
  const fresh = items.filter((item) => {
    const key = taskKey(item.title, item.dueDate);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (fresh.length === 0) return { created: 0, skipped: items.length };
  const last = await db.task.aggregate({ where: { columnId }, _max: { position: true } });
  const start = (last._max.position ?? -1) + 1;
  const rows = await db.task.createManyAndReturn({
    data: fresh.map((item, i) => ({
      title: item.title,
      description: item.description ?? null,
      ...(item.priority ? { priority: item.priority } : {}),
      dueDate: item.dueDate ?? null,
      position: start + i,
      columnId,
      projectId: col.projectId,
      subprojectId: col.subprojectId,
      creatorId: userId,
    })),
    select: { id: true, title: true },
  });
  try {
    await db.activityLog.createMany({
      data: rows.map((r) => ({
        projectId: col.projectId,
        subprojectId: col.subprojectId,
        taskId: r.id,
        userId,
        type: ActivityTypes.TASK_CREATED,
        metadata: JSON.stringify({ taskTitle: r.title, columnName }),
      })),
    });
  } catch {
    // Activity logging never breaks the write.
  }
  return { created: rows.length, skipped: items.length - rows.length };
}

export async function createAgencyTask(
  agencyId: string,
  clientAccountId: string,
  columnRef: string,
  input: { title: string },
  userId: string,
): Promise<{ id: string }> {
  const title = cleanTitle(input.title);
  const db = tenantDb(agencyId);
  const { columnId, col, columnName } = await resolveColumn(agencyId, clientAccountId, columnRef, userId);
  const column = { name: columnName };
  const last = await db.task.aggregate({ where: { columnId }, _max: { position: true } });
  const task = await db.task.create({
    data: { title, position: (last._max.position ?? -1) + 1, columnId, projectId: col.projectId, subprojectId: col.subprojectId, creatorId: userId },
    select: { id: true },
  });
  await log(agencyId, { projectId: col.projectId, subprojectId: col.subprojectId, taskId: task.id, userId, type: ActivityTypes.TASK_CREATED, metadata: { taskTitle: title, columnName: column?.name ?? "" } });
  return task;
}

export async function updateAgencyTask(
  agencyId: string,
  taskId: string,
  patch: { title?: string; description?: string | null; priority?: Priority; dueDate?: Date | null },
  userId: string,
): Promise<void> {
  const place = await assertProjectTask(agencyId, taskId);
  const db = tenantDb(agencyId);
  const data: { title?: string; description?: string | null; priority?: Priority; dueDate?: Date | null } = {};
  if (patch.title !== undefined) data.title = cleanTitle(patch.title);
  if (patch.description !== undefined) {
    const d = patch.description === null ? null : patch.description.trim() || null;
    if (d && d.length > TEXT_MAX) throw new AgencyTaskInputError("Descriptions can be at most 5,000 characters");
    data.description = d;
  }
  if (patch.priority !== undefined) data.priority = patch.priority;
  if (patch.dueDate !== undefined) data.dueDate = patch.dueDate;
  if (Object.keys(data).length === 0) return;
  const before = await db.task.findFirst({ where: { id: taskId }, select: { title: true, priority: true, dueDate: true } });
  await db.task.updateMany({ where: { id: taskId }, data });
  const base = { projectId: place.projectId, subprojectId: place.subprojectId, taskId, userId };
  const taskTitle = data.title ?? before?.title ?? "";
  if (data.title !== undefined) await log(agencyId, { ...base, type: ActivityTypes.TASK_TITLE_UPDATED, metadata: { taskTitle, oldTitle: before?.title } });
  if (data.priority !== undefined) await log(agencyId, { ...base, type: ActivityTypes.TASK_PRIORITY_UPDATED, metadata: { taskTitle, from: before?.priority, to: data.priority } });
  if (data.dueDate !== undefined) await log(agencyId, { ...base, type: ActivityTypes.TASK_DUE_DATE_UPDATED, metadata: { taskTitle, from: before?.dueDate?.toISOString() ?? null, to: data.dueDate?.toISOString() ?? null } });
  if (data.description !== undefined) await log(agencyId, { ...base, type: ActivityTypes.TASK_DESCRIPTION_UPDATED, metadata: { taskTitle } });
}

export async function moveAgencyTask(agencyId: string, taskId: string, toColumnId: string, toIndex: number, userId: string): Promise<void> {
  const place = await assertProjectTask(agencyId, taskId);
  const target = await assertProjectColumn(agencyId, toColumnId);
  if (target.subprojectId !== place.subprojectId) throw new AgencyTaskNotFound();
  const db = tenantDb(agencyId);
  const sp = place.subprojectId;
  const cur = await db.task.findFirst({ where: { id: taskId, subprojectId: sp }, select: { columnId: true } });
  if (!cur) throw new AgencyTaskNotFound();
  const from = cur.columnId;
  // Columns are shared with the team board, whose deletes leave gaps, so positions aren't assumed dense:
  // read the affected column(s) in display order, splice the task out and in at the requested index,
  // then renumber 0..n-1, writing only rows whose position (or column) changed.
  await db.$transaction(async (tx) => {
    const order = [{ position: "asc" as const }, { createdAt: "asc" as const }, { id: "asc" as const }];
    const read = (columnId: string) =>
      tx.task.findMany({ where: { columnId, subprojectId: sp }, orderBy: order, select: { id: true, position: true, columnId: true } });
    const source = await read(from);
    const moving = source.find((r) => r.id === taskId);
    if (!moving) throw new AgencyTaskNotFound();
    const rest = source.filter((r) => r.id !== taskId);
    const dest = from === toColumnId ? rest : await read(toColumnId);
    const at = Math.max(0, Math.min(Number.isFinite(toIndex) ? Math.trunc(toIndex) : dest.length, dest.length));
    const placed = [...dest.slice(0, at), moving, ...dest.slice(at)];
    const writes: { id: string; position: number; columnId: string; changed: boolean }[] = [];
    placed.forEach((r, i) => writes.push({ id: r.id, position: i, columnId: toColumnId, changed: r.position !== i || r.columnId !== toColumnId }));
    if (from !== toColumnId) rest.forEach((r, i) => writes.push({ id: r.id, position: i, columnId: from, changed: r.position !== i }));
    for (const w of writes) {
      if (!w.changed) continue;
      await tx.task.updateMany({ where: { id: w.id, subprojectId: sp }, data: { position: w.position, columnId: w.columnId } });
    }
  });
  if (from !== toColumnId) {
    const [fromCol, toCol, task] = await Promise.all([
      db.column.findFirst({ where: { id: from }, select: { name: true } }),
      db.column.findFirst({ where: { id: toColumnId }, select: { name: true } }),
      db.task.findFirst({ where: { id: taskId }, select: { title: true } }),
    ]);
    await log(agencyId, { projectId: place.projectId, subprojectId: place.subprojectId, taskId, userId, type: ActivityTypes.TASK_MOVED, metadata: { taskTitle: task?.title ?? "", fromColumn: fromCol?.name ?? "", toColumn: toCol?.name ?? "" } });
  }
}

/**
 * Moves a task to another sub-project of the same client project: it lands at the end of the
 * target's first column, and the gap it leaves in its old column is closed. completedAt follows
 * the target column through the database triggers.
 */
export async function moveAgencyTaskToSubproject(agencyId: string, taskId: string, toSubprojectId: string, userId: string): Promise<void> {
  const place = await assertProjectTask(agencyId, taskId);
  const target = await assertProjectSubproject(agencyId, toSubprojectId);
  if (target.projectId !== place.projectId) throw new AgencyTaskNotFound();
  if (toSubprojectId === place.subprojectId) return;
  const db = tenantDb(agencyId);
  const firstCol = await db.column.findFirst({ where: { subprojectId: toSubprojectId }, orderBy: { position: "asc" }, select: { id: true, name: true } });
  if (!firstCol) throw new AgencyTaskInputError("That sub-project has no columns yet");
  const moved = await db.$transaction(async (tx) => {
    const cur = await tx.task.findFirst({ where: { id: taskId, subprojectId: place.subprojectId }, select: { title: true, position: true, columnId: true } });
    if (!cur) throw new AgencyTaskNotFound();
    await tx.task.updateMany({ where: { columnId: cur.columnId, subprojectId: place.subprojectId, position: { gt: cur.position } }, data: { position: { decrement: 1 } } });
    // Last position + 1, not a count: team-side deletes can leave gaps in a shared column.
    const last = await tx.task.aggregate({ where: { columnId: firstCol.id, subprojectId: toSubprojectId }, _max: { position: true } });
    const at = (last._max.position ?? -1) + 1;
    await tx.task.updateMany({ where: { id: taskId, subprojectId: place.subprojectId }, data: { columnId: firstCol.id, subprojectId: toSubprojectId, position: at } });
    return cur;
  });
  const [fromSub, toSub] = await Promise.all([
    db.subproject.findFirst({ where: { id: place.subprojectId }, select: { name: true } }),
    db.subproject.findFirst({ where: { id: toSubprojectId }, select: { name: true } }),
  ]);
  const metadata = { taskTitle: moved.title, moveKind: "cross-subproject", fromSubproject: fromSub?.name ?? "", toSubproject: toSub?.name ?? "", toColumn: firstCol.name };
  // Log on both sub-projects so each one's activity feed shows the move (as the team's cross-project move does).
  await log(agencyId, { projectId: place.projectId, subprojectId: place.subprojectId, taskId, userId, type: ActivityTypes.TASK_MOVED, metadata: { ...metadata, direction: "out" } });
  await log(agencyId, { projectId: place.projectId, subprojectId: toSubprojectId, taskId, userId, type: ActivityTypes.TASK_MOVED, metadata: { ...metadata, direction: "in" } });
}

export async function deleteAgencyTask(agencyId: string, taskId: string, userId: string): Promise<void> {
  const place = await assertProjectTask(agencyId, taskId);
  const db = tenantDb(agencyId);
  const task = await db.task.findFirst({ where: { id: taskId }, select: { title: true, position: true, columnId: true } });
  await db.$transaction(async (tx) => {
    await tx.clientWorkHidden.deleteMany({ where: { kind: "TASK", refId: taskId } });
    await tx.task.deleteMany({ where: { id: taskId } });
    // Close the gap so column positions stay contiguous (moveAgencyTask relies on it).
    if (task) await tx.task.updateMany({ where: { columnId: task.columnId, subprojectId: place.subprojectId, position: { gt: task.position } }, data: { position: { decrement: 1 } } });
  });
  await log(agencyId, { projectId: place.projectId, subprojectId: place.subprojectId, taskId: null, userId, type: ActivityTypes.TASK_DELETED, metadata: { taskTitle: task?.title ?? "" } });
}

export async function addAgencyTaskComment(agencyId: string, taskId: string, body: string, userId: string): Promise<{ id: string }> {
  const place = await assertProjectTask(agencyId, taskId);
  const content = typeof body === "string" ? body.trim() : "";
  if (!content) throw new AgencyTaskInputError("Write a comment first");
  if (content.length > TEXT_MAX) throw new AgencyTaskInputError("Comments can be at most 5,000 characters");
  const row = await tenantDb(agencyId).comment.create({ data: { content, taskId, authorId: userId }, select: { id: true } });
  await log(agencyId, { projectId: place.projectId, subprojectId: place.subprojectId, taskId, userId, type: ActivityTypes.COMMENT_ADDED, metadata: {} });
  return row;
}

export async function deleteAgencyTaskComment(agencyId: string, commentId: string, userId: string): Promise<{ clientAccountId: string | null }> {
  const db = tenantDb(agencyId);
  const c = await db.comment.findFirst({ where: { id: commentId, authorId: userId, task: { project: CLIENT_PROJECT } }, select: { id: true, task: { select: { project: { select: { clientAccountId: true } } } } } });
  if (!c) throw new AgencyTaskNotFound();
  await db.comment.deleteMany({ where: { id: commentId, authorId: userId } });
  return { clientAccountId: c.task.project.clientAccountId };
}

export async function addAgencyTaskLink(agencyId: string, taskId: string, url: string, title: string | null): Promise<{ id: string }> {
  await assertProjectTask(agencyId, taskId);
  const clean = normalizeWorkUrl(url);
  if (!clean) throw new AgencyTaskInputError("Links must start with http:// or https://");
  const label = title?.trim() || null;
  if (label && label.length > TITLE_MAX) throw new AgencyTaskInputError("Link titles can be at most 200 characters");
  const db = tenantDb(agencyId);
  const last = await db.taskLink.aggregate({ where: { taskId }, _max: { position: true } });
  return db.taskLink.create({ data: { taskId, url: clean, title: label, position: (last._max.position ?? -1) + 1 }, select: { id: true } });
}

export async function removeAgencyTaskLink(agencyId: string, linkId: string): Promise<{ clientAccountId: string | null }> {
  const db = tenantDb(agencyId);
  const l = await db.taskLink.findFirst({ where: { id: linkId, task: { project: CLIENT_PROJECT } }, select: { id: true, task: { select: { project: { select: { clientAccountId: true } } } } } });
  if (!l) throw new AgencyTaskNotFound();
  await db.taskLink.deleteMany({ where: { id: linkId } });
  return { clientAccountId: l.task.project.clientAccountId };
}

export type AgencyTaskListRow = AgencyTaskRow & {
  clientAccountId: string;
  clientName: string;
  subprojectId: string;
  subprojectName: string;
  columnName: string;
  isDone: boolean;
  /** The sub-project's "Show on client report" switch (`onReport` is the per-task flag only). */
  boardOnReport: boolean;
};

const DAY = 86_400_000;

export async function listAgencyTasks(
  agencyId: string,
  filters: { clientAccountId?: string; subprojectId?: string; assigneeId?: string; due?: "overdue" | "week" | "none"; includeDone?: boolean },
  now: Date = new Date(),
): Promise<AgencyTaskListRow[]> {
  const db = tenantDb(agencyId);
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const and: object[] = [];
  and.push(filters.includeDone ? { OR: [{ completedAt: null }, { completedAt: { gte: new Date(now.getTime() - 30 * DAY) } }] } : { completedAt: null });
  if (filters.subprojectId) and.push({ subprojectId: filters.subprojectId });
  if (filters.assigneeId) and.push({ assignees: { some: { id: filters.assigneeId } } });
  if (filters.due === "overdue") and.push({ dueDate: { lt: today } });
  if (filters.due === "week") and.push({ dueDate: { gte: today, lt: new Date(today.getTime() + 8 * DAY) } });
  if (filters.due === "none") and.push({ dueDate: null });
  const rows = await db.task.findMany({
    where: {
      project: { clientAccountId: filters.clientAccountId ?? { not: null } },
      AND: and,
    },
    orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
    select: {
      id: true, title: true, description: true, priority: true, dueDate: true, position: true, columnId: true, completedAt: true, subprojectId: true,
      project: { select: { clientAccountId: true } },
    },
  });
  const ids = rows.map((r) => r.id);
  const [colRows, subRows, clientRows] = await Promise.all([
    db.column.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.columnId))] } }, select: { id: true, name: true, isDone: true } }),
    db.subproject.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.subprojectId))] } }, select: { id: true, name: true, showOnReport: true } }),
    db.clientAccount.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.project.clientAccountId).filter((x): x is string => !!x))] } }, select: { id: true, businessName: true } }),
  ]);
  const colById = new Map(colRows.map((c) => [c.id, c]));
  const clientById = new Map(clientRows.map((c) => [c.id, c.businessName]));
  const subById = new Map(subRows.map((x) => [x.id, x]));
  const [hidden, comments, links] = ids.length
    ? await Promise.all([
        db.clientWorkHidden.findMany({ where: { kind: "TASK", refId: { in: ids } }, select: { refId: true } }),
        db.comment.groupBy({ by: ["taskId"], where: { taskId: { in: ids } }, _count: { _all: true } }),
        db.taskLink.groupBy({ by: ["taskId"], where: { taskId: { in: ids } }, _count: { _all: true } }),
      ])
    : [[], [], []];
  const commentCount = new Map(comments.map((c) => [c.taskId, c._count._all]));
  const linkCount = new Map(links.map((c) => [c.taskId, c._count._all]));
  const hiddenIds = new Set(hidden.map((h) => h.refId));
  return rows.map((r) => ({
    id: r.id, title: r.title, description: r.description, priority: r.priority, dueDate: r.dueDate, position: r.position, columnId: r.columnId, completedAt: r.completedAt,
    commentCount: commentCount.get(r.id) ?? 0,
    linkCount: linkCount.get(r.id) ?? 0,
    onReport: !hiddenIds.has(r.id),
    clientAccountId: r.project.clientAccountId ?? "",
    clientName: clientById.get(r.project.clientAccountId ?? "") ?? "",
    subprojectId: r.subprojectId,
    subprojectName: subById.get(r.subprojectId)?.name ?? "",
    boardOnReport: subById.get(r.subprojectId)?.showOnReport ?? false,
    columnName: colById.get(r.columnId)?.name ?? "",
    isDone: colById.get(r.columnId)?.isDone ?? false,
  }));
}
