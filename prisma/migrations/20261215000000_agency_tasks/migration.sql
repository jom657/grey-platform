ALTER TYPE "WorkKind" ADD VALUE IF NOT EXISTS 'TASK';
ALTER TABLE "Subproject" ADD COLUMN "isAgencyBoard" BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX "Subproject_one_agency_board_per_project" ON "Subproject"("projectId") WHERE "isAgencyBoard";
UPDATE "Agency" SET "features" = array_append("features", 'tool:tasks') WHERE NOT ('tool:tasks' = ANY("features"));
