-- Add Subproject model and link Column and Task to Subproject

-- 1. Create Subproject table
CREATE TABLE "Subproject" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "position" INTEGER NOT NULL DEFAULT 0,
  "projectId" TEXT NOT NULL,
  "departmentId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Subproject_pkey" PRIMARY KEY ("id")
);

-- 2. Add FK constraints on Subproject
ALTER TABLE "Subproject"
  ADD CONSTRAINT "Subproject_projectId_fkey"
  FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Subproject"
  ADD CONSTRAINT "Subproject_departmentId_fkey"
  FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 3. Add nullable subprojectId to Column and Task
ALTER TABLE "Column" ADD COLUMN "subprojectId" TEXT;
ALTER TABLE "Task" ADD COLUMN "subprojectId" TEXT;

-- 4. Create one "General" subproject per project using deterministic ID
INSERT INTO "Subproject" ("id", "name", "position", "projectId", "updatedAt")
SELECT 'sp_' || id, 'General', 0, id, NOW()
FROM "Project";

-- 5. Link all existing columns and tasks to their project's General subproject
UPDATE "Column" SET "subprojectId" = 'sp_' || "projectId";
UPDATE "Task" SET "subprojectId" = 'sp_' || "projectId";

-- 6. Make subprojectId NOT NULL
ALTER TABLE "Column" ALTER COLUMN "subprojectId" SET NOT NULL;
ALTER TABLE "Task" ALTER COLUMN "subprojectId" SET NOT NULL;

-- 7. Add FK constraints
ALTER TABLE "Column"
  ADD CONSTRAINT "Column_subprojectId_fkey"
  FOREIGN KEY ("subprojectId") REFERENCES "Subproject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Task"
  ADD CONSTRAINT "Task_subprojectId_fkey"
  FOREIGN KEY ("subprojectId") REFERENCES "Subproject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 8. Add indexes
CREATE INDEX "Subproject_projectId_idx" ON "Subproject"("projectId");
CREATE INDEX "Column_subprojectId_idx" ON "Column"("subprojectId");
CREATE INDEX "Task_subprojectId_idx" ON "Task"("subprojectId");
