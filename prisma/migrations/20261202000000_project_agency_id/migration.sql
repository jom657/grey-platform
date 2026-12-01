SET lock_timeout = '5s';

-- Project.agencyId: the tenant key, kept equal to the client's agency by a
-- composite foreign key (spec 2026-12-01-platform-data-scalability-design §3.2).

-- 1. Add nullable, backfill, then require it.
ALTER TABLE "Project" ADD COLUMN "agencyId" TEXT;

UPDATE "Project" p
   SET "agencyId" = c."agencyId"
  FROM "ClientAccount" c
 WHERE c.id = p."clientAccountId";

-- Projects with no client are, in existing data, the house agency's internal
-- work (that's how the app treated them until now). New ones must carry an
-- explicit agency: the column has no default.
UPDATE "Project" SET "agencyId" = 'agency_magnet' WHERE "agencyId" IS NULL;

ALTER TABLE "Project" ALTER COLUMN "agencyId" SET NOT NULL;

-- 2. Keys and indexes.
CREATE UNIQUE INDEX "ClientAccount_id_agencyId_key" ON "ClientAccount"("id", "agencyId");
CREATE INDEX "Project_agencyId_status_idx" ON "Project"("agencyId", "status");
CREATE UNIQUE INDEX "Project_clientAccountId_agencyId_key" ON "Project"("clientAccountId", "agencyId");

-- 3. Foreign keys. The single-column client FK (ON DELETE SET NULL) is replaced
-- by the composite one: moving a client cascades to its project in the same
-- statement, a mismatched agency is rejected, and a client with a project can't
-- be deleted (the app archives instead). With a NULL clientAccountId the
-- composite FK isn't checked (MATCH SIMPLE); the agency FK still is.
ALTER TABLE "Project" DROP CONSTRAINT "Project_clientAccountId_fkey";

ALTER TABLE "Project" ADD CONSTRAINT "Project_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Project" ADD CONSTRAINT "Project_clientAccountId_agencyId_fkey" FOREIGN KEY ("clientAccountId", "agencyId") REFERENCES "ClientAccount"("id", "agencyId") ON DELETE RESTRICT ON UPDATE CASCADE;
