SET lock_timeout = '5s';

-- Completion as database-maintained state (spec 2026-12-01-platform-data-scalability-design §3.3).
-- Column.isDone says which columns mean "finished"; Task.completedAt is kept in
-- step by triggers, so every write path (kanban, bulk, REST, MCP, WhatsApp,
-- templates, raw SQL) gets it for free.

-- 1. Columns.
ALTER TABLE "Column" ADD COLUMN "isDone" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "TemplateColumn" ADD COLUMN "isDone" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Task" ADD COLUMN "completedAt" TIMESTAMPTZ(3);

-- 2. Backfill. This is the ONE place a column-name match is allowed: it
-- reproduces the rule the app used until now (name contains done / complete /
-- finished, plus an exact "closed"). After this, completion is the flag.
UPDATE "Column" SET "isDone" = true
 WHERE lower("name") ~ '(done|complete|finished)' OR lower(btrim("name")) = 'closed';

UPDATE "TemplateColumn" SET "isDone" = true
 WHERE lower("name") ~ '(done|complete|finished)' OR lower(btrim("name")) = 'closed';

-- updatedAt is the best timestamp we have for when a done task last moved.
UPDATE "Task" t SET "completedAt" = COALESCE(t."updatedAt", now())
  FROM "Column" c
 WHERE c.id = t."columnId" AND c."isDone";

-- 3. Indexes. (projectId, completedAt) leads with the FK column, so the old
-- single-column Task(projectId) index is redundant.
CREATE INDEX "Task_projectId_completedAt_idx" ON "Task"("projectId", "completedAt");
DROP INDEX "Task_projectId_idx";
CREATE INDEX "Task_dueDate_id_open_idx" ON "Task"("dueDate", "id") WHERE "completedAt" IS NULL;

-- 4. Task trigger: a task entering a done column gets completedAt; leaving
-- clears it; moving between two done columns keeps the original time.
CREATE FUNCTION task_set_completed_at() RETURNS trigger
LANGUAGE plpgsql AS $fn$
DECLARE
  new_done boolean;
  old_done boolean;
BEGIN
  SELECT "isDone" INTO new_done FROM "Column" WHERE id = NEW."columnId";
  new_done := COALESCE(new_done, false);

  IF TG_OP = 'INSERT' THEN
    IF new_done THEN
      NEW."completedAt" := COALESCE(NEW."completedAt", now());
    ELSE
      NEW."completedAt" := NULL;
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE OF "columnId": nothing to do when the column did not change.
  IF NEW."columnId" IS NOT DISTINCT FROM OLD."columnId" THEN
    RETURN NEW;
  END IF;

  IF NOT new_done THEN
    NEW."completedAt" := NULL;
    RETURN NEW;
  END IF;

  SELECT "isDone" INTO old_done FROM "Column" WHERE id = OLD."columnId";
  IF COALESCE(old_done, false) AND OLD."completedAt" IS NOT NULL THEN
    NEW."completedAt" := OLD."completedAt";
  ELSE
    NEW."completedAt" := now();
  END IF;
  RETURN NEW;
END
$fn$;

CREATE TRIGGER trg_task_completed_at
  BEFORE INSERT OR UPDATE OF "columnId" ON "Task"
  FOR EACH ROW EXECUTE FUNCTION task_set_completed_at();

-- 5. Column trigger: flipping isDone updates the column's tasks in one statement.
CREATE FUNCTION column_sync_task_completed_at() RETURNS trigger
LANGUAGE plpgsql AS $fn$
BEGIN
  IF NEW."isDone" THEN
    UPDATE "Task" SET "completedAt" = now()
     WHERE "columnId" = NEW.id AND "completedAt" IS NULL;
  ELSE
    UPDATE "Task" SET "completedAt" = NULL
     WHERE "columnId" = NEW.id AND "completedAt" IS NOT NULL;
  END IF;
  RETURN NULL;
END
$fn$;

CREATE TRIGGER trg_column_is_done
  AFTER UPDATE OF "isDone" ON "Column"
  FOR EACH ROW
  WHEN (OLD."isDone" IS DISTINCT FROM NEW."isDone")
  EXECUTE FUNCTION column_sync_task_completed_at();
