// My Tasks data: keyset-paginated on (coalesce(dueDate, 'infinity'), id), 50 per page,
// open tasks by default, visibility rules applied in SQL so pages have no holes.
// Always 2 queries: one raw statement (page ids + total) and one joined findMany.
import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { decodeCursor, encodeCursor } from "@/lib/pagination/keyset";

export const MY_TASKS_PAGE_SIZE = 50;

export interface QueryMyTasksOptions {
  userId: string;
  isAdminOrManager: boolean;
  /** Display filter only (the agency switcher); never access control. */
  agencyScope: string | null;
  cursor?: string | null;
  includeCompleted?: boolean;
  pageSize?: number;
}

type PageRow = { id: string; dueDate: Date | null; total: bigint | number };

/** Cursor values are [dueDate ISO | null (undated), id]; anything else is a first page. */
function parseCursor(cursor: string | null | undefined): { due: string; id: string } | null {
  const v = decodeCursor(cursor);
  if (!v || v.length !== 2) return null;
  const [due, id] = v;
  if (typeof id !== "string") return null;
  if (due === null) return { due: "infinity", id };
  if (typeof due !== "string" || Number.isNaN(Date.parse(due))) return null;
  return { due, id };
}

export async function queryMyTasks(opts: QueryMyTasksOptions) {
  const { userId, isAdminOrManager, agencyScope } = opts;
  const pageSize = opts.pageSize ?? MY_TASKS_PAGE_SIZE;
  const cur = parseCursor(opts.cursor);

  const visible = Prisma.sql`
    SELECT t.id, t."dueDate", coalesce(t."dueDate", 'infinity'::timestamp) AS due_key
      FROM "Task" t
      JOIN "Project" p ON p.id = t."projectId"
     WHERE p.status <> 'COMPLETED'
       ${agencyScope ? Prisma.sql`AND p."agencyId" = ${agencyScope}` : Prisma.empty}
       ${opts.includeCompleted ? Prisma.empty : Prisma.sql`AND t."completedAt" IS NULL`}
       AND (
         EXISTS (SELECT 1 FROM "Subtask" s WHERE s."taskId" = t.id AND s."assigneeId" = ${userId})
         OR (
           EXISTS (SELECT 1 FROM "_TaskAssignees" a WHERE a."A" = t.id AND a."B" = ${userId})
           AND (
             NOT EXISTS (SELECT 1 FROM "Subtask" s WHERE s."taskId" = t.id)
             OR (
               NOT EXISTS (SELECT 1 FROM "Subtask" s WHERE s."taskId" = t.id AND s."assigneeId" IS NOT NULL AND s."assigneeId" <> ${userId})
               AND (
                 ${isAdminOrManager}
                 OR (SELECT count(*) FROM "_TaskAssignees" a WHERE a."A" = t.id) <= 1
               )
             )
           )
         )
       )`;

  const rows = await prisma.$queryRaw<PageRow[]>`
    WITH visible AS (${visible})
    SELECT v.id, v."dueDate", (SELECT count(*) FROM visible) AS total
      FROM visible v
     ${cur ? Prisma.sql`WHERE (v.due_key, v.id) > (${cur.due}::timestamp, ${cur.id})` : Prisma.empty}
     ORDER BY v.due_key, v.id
     LIMIT ${pageSize + 1}`;

  // total is computed over the whole visible set; when the page is empty fall back to 0.
  const total = rows.length > 0 ? Number(rows[0].total) : cur ? null : 0;
  const hasMore = rows.length > pageSize;
  const pageRows = hasMore ? rows.slice(0, pageSize) : rows;
  const last = pageRows[pageRows.length - 1];
  const nextCursor = hasMore && last ? encodeCursor([last.dueDate ? last.dueDate.toISOString() : null, last.id]) : null;

  if (pageRows.length === 0) return { items: [], nextCursor: null, total: total ?? 0 };

  const tasks = await prisma.task.findMany({
    where: { id: { in: pageRows.map((r) => r.id) } },
    relationLoadStrategy: "join",
    include: {
      column: { select: { id: true, name: true, color: true, position: true, isDone: true } },
      project: { select: { id: true, name: true, status: true } },
      subproject: { select: { id: true, name: true } },
      assignees: { select: { id: true, name: true, email: true, image: true } },
      creator: { select: { id: true, name: true, email: true, image: true } },
      subtasks: {
        orderBy: { position: "asc" },
        include: {
          assignee: { select: { id: true, name: true, email: true, image: true } },
          links: { orderBy: { position: "asc" }, select: { id: true, url: true, title: true, position: true } },
        },
      },
      _count: { select: { comments: true } },
    },
  });
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const items = pageRows.flatMap((r) => {
    const t = byId.get(r.id);
    if (!t) return [];
    // A user with subtasks of their own sees only those.
    const mine = t.subtasks.filter((s) => s.assigneeId === userId);
    return [mine.length > 0 ? { ...t, subtasks: mine } : t];
  });
  return { items, nextCursor, total: total ?? items.length };
}
