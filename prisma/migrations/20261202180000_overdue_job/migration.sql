-- A4: overdue notices and reminders are produced by one scheduled set-based job
-- (src/lib/notifications/overdue-job.ts); the notification check route only reads.

ALTER TABLE "Notification" ADD COLUMN "dueDate" TIMESTAMP(3);

-- Existing OVERDUE rows were one per task per day. Give the oldest one per
-- (user, task) the task's current due date, so the first job run does not
-- notify everybody again. The other rows keep a NULL dueDate (NULLs never
-- collide in the unique index below).
WITH ranked AS (
  SELECT n."id", t."dueDate",
         row_number() OVER (PARTITION BY n."userId", n."taskId" ORDER BY n."createdAt", n."id") AS rn
  FROM "Notification" n
  JOIN "Task" t ON t."id" = n."taskId"
  WHERE n."type" = 'OVERDUE' AND t."dueDate" IS NOT NULL
)
UPDATE "Notification" n
SET "dueDate" = ranked."dueDate"
FROM ranked
WHERE ranked."id" = n."id" AND ranked.rn = 1;

-- One OVERDUE notice per (user, task, due date). Raw object: registered in prisma/raw-objects.ts.
CREATE UNIQUE INDEX "Notification_overdue_once_idx"
  ON "Notification"("userId", "taskId", "dueDate")
  WHERE "type" = 'OVERDUE';

-- The notification check reads the newest rows for one user.
CREATE INDEX "Notification_userId_createdAt_idx" ON "Notification"("userId", "createdAt" DESC);
