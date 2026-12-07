ALTER TABLE "Subproject" ADD COLUMN "showOnReport" BOOLEAN NOT NULL DEFAULT false;
UPDATE "Subproject" SET "showOnReport" = true WHERE "isAgencyBoard" = true;
UPDATE "Subproject" SET "name" = 'Agency tasks' WHERE "isAgencyBoard" = true AND "name" = 'Tasks';
