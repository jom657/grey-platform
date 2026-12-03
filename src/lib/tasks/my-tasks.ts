// My Tasks data: keyset-paginated on (coalesce(dueDate, 'infinity'), id), 50 per page,
// open tasks by default, visibility rules applied in SQL so pages have no holes.
// 3 queries, constant: the page of ids, the total, and one raw SQL load of the page's rows
// (JSON-aggregated joins; no ORM-wide relation-join strategy).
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

type PageRow = { id: string; dueDate: Date | null };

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

export type MyTaskRow = import("@/components/board/my-tasks-board").MyTaskWithProject;

/** The user's own candidate tasks first (assignee rows, subtask rows), then the visibility rules. */
function visibleTasksSql(o: { userId: string; isAdminOrManager: boolean; agencyScope: string | null; includeCompleted: boolean }) {
  const { userId, isAdminOrManager, agencyScope, includeCompleted } = o;
  return Prisma.sql`
    mine AS (
      SELECT a."A" AS id FROM "_TaskAssignees" a WHERE a."B" = ${userId}
      UNION
      SELECT s."taskId" AS id FROM "Subtask" s WHERE s."assigneeId" = ${userId}
    ),
    visible AS (
      SELECT t.id, t."dueDate", coalesce(t."dueDate", 'infinity'::timestamp) AS due_key
        FROM mine m
        JOIN "Task" t ON t.id = m.id
        JOIN "Project" p ON p.id = t."projectId"
       WHERE p.status <> 'COMPLETED'
         ${agencyScope ? Prisma.sql`AND p."agencyId" = ${agencyScope}` : Prisma.empty}
         ${includeCompleted ? Prisma.empty : Prisma.sql`AND t."completedAt" IS NULL`}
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
         )
    )`;
}

const userJson = (alias: string) =>
  Prisma.sql`json_build_object('id', ${Prisma.raw(alias)}.id, 'name', ${Prisma.raw(alias)}.name, 'email', ${Prisma.raw(alias)}.email, 'image', ${Prisma.raw(alias)}.image)`;

export async function queryMyTasks(opts: QueryMyTasksOptions) {
  const { userId, isAdminOrManager, agencyScope } = opts;
  const pageSize = opts.pageSize ?? MY_TASKS_PAGE_SIZE;
  const cur = parseCursor(opts.cursor);
  const ctes = visibleTasksSql({ userId, isAdminOrManager, agencyScope, includeCompleted: !!opts.includeCompleted });

  const [rows, totalRows] = await Promise.all([
    prisma.$queryRaw<PageRow[]>`
      WITH ${ctes}
      SELECT v.id, v."dueDate"
        FROM visible v
       ${cur ? Prisma.sql`WHERE (v.due_key, v.id) > (${cur.due}::timestamp, ${cur.id})` : Prisma.empty}
       ORDER BY v.due_key, v.id
       LIMIT ${pageSize + 1}`,
    prisma.$queryRaw<{ total: bigint | number }[]>`
      WITH ${ctes}
      SELECT count(*) AS total FROM visible`,
  ]);
  const total = Number(totalRows[0]?.total ?? 0);

  const hasMore = rows.length > pageSize;
  const pageRows = hasMore ? rows.slice(0, pageSize) : rows;
  const last = pageRows[pageRows.length - 1];
  const nextCursor = hasMore && last ? encodeCursor([last.dueDate ? last.dueDate.toISOString() : null, last.id]) : null;
  if (pageRows.length === 0) return { items: [], nextCursor: null, total };

  const tasks = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT t.*,
      json_build_object('id', c.id, 'name', c.name, 'color', c.color, 'position', c.position, 'isDone', c."isDone") AS "column",
      json_build_object('id', p.id, 'name', p.name, 'status', p.status::text) AS project,
      CASE WHEN sp.id IS NULL THEN NULL ELSE json_build_object('id', sp.id, 'name', sp.name) END AS subproject,
      COALESCE((SELECT json_agg(${userJson("u")}) FROM "_TaskAssignees" a JOIN "User" u ON u.id = a."B" WHERE a."A" = t.id), '[]'::json) AS assignees,
      (SELECT ${userJson("cu")} FROM "User" cu WHERE cu.id = t."creatorId") AS creator,
      COALESCE((
        SELECT json_agg(json_build_object(
                 'id', s.id, 'title', s.title, 'description', s.description, 'completed', s.completed,
                 'position', s.position, 'taskId', s."taskId", 'assigneeId', s."assigneeId",
                 'assignee', CASE WHEN su.id IS NULL THEN NULL ELSE ${userJson("su")} END,
                 'links', COALESCE((SELECT json_agg(json_build_object('id', l.id, 'url', l.url, 'title', l.title, 'position', l.position) ORDER BY l.position)
                                      FROM "SubtaskLink" l WHERE l."subtaskId" = s.id), '[]'::json)
               ) ORDER BY s.position)
          FROM "Subtask" s LEFT JOIN "User" su ON su.id = s."assigneeId"
         WHERE s."taskId" = t.id), '[]'::json) AS subtasks,
      (SELECT count(*) FROM "Comment" cm WHERE cm."taskId" = t.id)::int AS comment_count
    FROM "Task" t
    JOIN "Column" c ON c.id = t."columnId"
    JOIN "Project" p ON p.id = t."projectId"
    LEFT JOIN "Subproject" sp ON sp.id = t."subprojectId"
    WHERE t.id IN (${Prisma.join(pageRows.map((r) => r.id))})`;

  const byId = new Map(tasks.map((t) => [t.id as string, t]));
  const items = pageRows.flatMap((r) => {
    const raw = byId.get(r.id);
    if (!raw) return [];
    const { comment_count, subtasks, ...t } = raw as Record<string, unknown> & { comment_count: number; subtasks: { assigneeId: string | null }[] };
    // A user with subtasks of their own sees only those.
    const mine = subtasks.filter((s) => s.assigneeId === userId);
    return [{ ...t, subtasks: mine.length > 0 ? mine : subtasks, _count: { comments: comment_count } }];
  });
  return { items: items as unknown as MyTaskRow[], nextCursor, total };
}
