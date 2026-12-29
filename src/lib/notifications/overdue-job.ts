// Overdue notices and due-soon reminders, produced by one scheduled set-based job
// (every 15 minutes, src/lib/scheduler.ts). /api/notifications/check only reads.
//
// Query budget: 2 statements for the whole run, however many tasks are overdue
// (the reminder statement claims, re-arms and notifies in one go; the overdue
// statement is a single INSERT ... SELECT). Due-soon emails follow, one pass over
// the rows the first statement actually inserted, so nothing is sent twice.
//
// Recipients and text are unchanged from the old per-poll code:
//  - OVERDUE: every assignee and the creator of an open task past its due date, unless
//    they switched overdue reminders off. No email (overdue tasks are in the daily digest).
//  - DUE_SOON: the reminder's own user, at most one notice per (user, task) per hour;
//    email goes to that user (role-checked) and the project's managers.
// New: agency staff (role AGENCY) and inactive users are never recipients, and tasks that
// are completed, or whose project is COMPLETED or CANCELED, produce nothing.
import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { queueEmailWithRoleCheck } from "@/lib/notifications/email-queue";
import { getManagersForProject } from "@/lib/notification-permissions";

type FiredReminder = { userId: string; taskId: string; projectId: string; isAssignee: boolean };

// `scope.projectIds` restricts a run to those projects (tests use it so a simulated clock
// never touches other data); the scheduler always runs unscoped.
export async function runOverdueJob(
  now: Date,
  scope?: { projectIds: string[] },
): Promise<{ created: number; reminders: number }> {
  const reminderScope = scope
    ? Prisma.sql`AND "taskId" IN (SELECT "id" FROM "Task" WHERE "projectId" = ANY(${scope.projectIds}))`
    : Prisma.empty;
  const taskScope = scope ? Prisma.sql`AND t."projectId" = ANY(${scope.projectIds})` : Prisma.empty;
  // 1. Reminders: claim every due PENDING reminder (so a second run cannot fire it again),
  //    re-arm recurring ones, and notify. Data-modifying CTEs always run.
  const fired = await prisma.$queryRaw<FiredReminder[]>`
    WITH claimed AS (
      UPDATE "Reminder"
      SET "status" = 'FIRED', "firedAt" = ${now}
      WHERE "status" = 'PENDING' AND "triggerAt" <= ${now} ${reminderScope}
      RETURNING "id", "taskId", "userId", "type", "triggerAt", "isRecurring", "recurPattern"
    ),
    rearmed AS (
      INSERT INTO "Reminder" ("id", "taskId", "userId", "type", "triggerAt", "isRecurring", "recurPattern")
      SELECT gen_random_uuid()::text, c."taskId", c."userId", 'RECURRING'::"ReminderType",
             CASE c."recurPattern"
               WHEN 'daily' THEN c."triggerAt" + interval '1 day'
               WHEN 'weekly' THEN c."triggerAt" + interval '7 days'
               ELSE c."triggerAt" + interval '1 month'
             END,
             true, c."recurPattern"
      FROM claimed c
      WHERE c."isRecurring" AND c."recurPattern" IN ('daily', 'weekly', 'monthly')
      RETURNING 1
    ),
    targets AS (
      SELECT DISTINCT ON (c."userId", c."taskId")
             c."userId", c."taskId", c."type", t."title", t."projectId",
             EXISTS (SELECT 1 FROM "_TaskAssignees" ta WHERE ta."A" = t."id" AND ta."B" = c."userId") AS "isAssignee"
      FROM claimed c
      JOIN "Task" t ON t."id" = c."taskId"
      JOIN "Project" p ON p."id" = t."projectId"
      JOIN "User" u ON u."id" = c."userId"
      WHERE t."completedAt" IS NULL
        AND p."status" NOT IN ('COMPLETED', 'CANCELED')
        AND u."isActive" AND u."role" <> 'AGENCY'
        AND NOT EXISTS (
          SELECT 1 FROM "Notification" n
          WHERE n."userId" = c."userId" AND n."taskId" = c."taskId" AND n."type" = 'DUE_SOON'
            AND n."createdAt" >= (${now}::timestamp - interval '1 hour')
        )
      ORDER BY c."userId", c."taskId"
    ),
    inserted AS (
      INSERT INTO "Notification" ("id", "type", "title", "message", "taskId", "userId", "createdAt")
      SELECT gen_random_uuid()::text, 'DUE_SOON'::"NotificationType", 'Task Due Soon',
             '"' || g."title" || '" is due ' || CASE g."type"
               WHEN 'BEFORE_1_WEEK' THEN 'in 1 week'
               WHEN 'BEFORE_3_DAYS' THEN 'in 3 days'
               WHEN 'BEFORE_1_DAY' THEN 'tomorrow'
               WHEN 'BEFORE_1_HOUR' THEN 'in 1 hour'
               WHEN 'BEFORE_5_MINUTES' THEN 'in 5 minutes'
               ELSE 'soon'
             END,
             g."taskId", g."userId", ${now}
      FROM targets g
      RETURNING "userId", "taskId"
    )
    SELECT i."userId", i."taskId", g."projectId", g."isAssignee"
    FROM inserted i
    JOIN targets g ON g."userId" = i."userId" AND g."taskId" = i."taskId"
  `;

  // 2. Overdue: one INSERT ... SELECT, once per (user, task, dueDate).
  const overdue = await prisma.$queryRaw<{ id: string }[]>`
    INSERT INTO "Notification" ("id", "type", "title", "message", "taskId", "userId", "dueDate", "createdAt")
    SELECT gen_random_uuid()::text, 'OVERDUE'::"NotificationType", 'Task Overdue',
           '"' || t."title" || '" is overdue', t."id", r."userId", t."dueDate", ${now}
    FROM "Task" t
    JOIN "Project" p ON p."id" = t."projectId"
    CROSS JOIN LATERAL (
      SELECT t."creatorId" AS "userId"
      UNION
      SELECT ta."B" FROM "_TaskAssignees" ta WHERE ta."A" = t."id"
    ) r
    JOIN "User" u ON u."id" = r."userId" AND u."isActive" AND u."role" <> 'AGENCY'
    LEFT JOIN "UserNotificationPreference" pref ON pref."userId" = u."id"
    WHERE t."completedAt" IS NULL
      AND t."dueDate" < ${now}
      AND p."status" NOT IN ('COMPLETED', 'CANCELED')
      AND COALESCE(pref."enableOverdueReminders", true)
      ${taskScope}
    ON CONFLICT ("userId", "taskId", "dueDate") WHERE "type" = 'OVERDUE' DO NOTHING
    RETURNING "id"
  `;

  await queueDueSoonEmails(fired);

  return { created: overdue.length + fired.length, reminders: fired.length };
}

// Same emails as before, driven only by the notices the statement above inserted.
// queueEmailWithRoleCheck goes through the normal send layer (digest queue, role and
// white-label guards, OUTBOUND_MODE at send time). Failures never fail the job.
async function queueDueSoonEmails(fired: FiredReminder[]): Promise<void> {
  const managersByProject = new Map<string, Promise<{ id: string }[]>>();
  for (const f of fired) {
    try {
      await queueEmailWithRoleCheck(
        f.userId,
        "TASK_DUE_SOON",
        "DEADLINE_APPROACHING",
        { taskId: f.taskId },
        { isAssignee: f.isAssignee },
      );
      let managers = managersByProject.get(f.projectId);
      if (!managers) {
        managers = getManagersForProject(f.projectId);
        managersByProject.set(f.projectId, managers);
      }
      for (const m of await managers) {
        if (m.id === f.userId) continue;
        await queueEmailWithRoleCheck(
          m.id,
          "TASK_DUE_SOON",
          "DEADLINE_APPROACHING",
          { taskId: f.taskId },
          { isAssignee: false },
        );
      }
    } catch (err) {
      console.error("[overdue-job] due-soon email failed:", err);
    }
  }
}
