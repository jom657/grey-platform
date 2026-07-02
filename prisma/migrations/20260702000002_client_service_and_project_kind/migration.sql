-- CreateEnum
CREATE TYPE "ProjectKind" AS ENUM ('CLIENT', 'INTERNAL');

-- AlterTable: client dedup key + project kind
ALTER TABLE "ClientAccount" ADD COLUMN     "dedupKey" TEXT;
ALTER TABLE "Project" ADD COLUMN     "kind" "ProjectKind" NOT NULL DEFAULT 'CLIENT';

-- CreateTable: client-owned services (replaces per-project ProjectService)
CREATE TABLE "ClientService" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "code" "ServiceCode" NOT NULL,
    "packageKey" TEXT,
    "billingStatus" "BillingStatus" NOT NULL DEFAULT 'ACTIVE',
    "lastPaidAt" TIMESTAMP(3),
    "requestedByClient" BOOLEAN NOT NULL DEFAULT false,
    "provisionedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClientService_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ClientService_clientAccountId_idx" ON "ClientService"("clientAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "ClientService_clientAccountId_code_key" ON "ClientService"("clientAccountId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "ClientAccount_dedupKey_key" ON "ClientAccount"("dedupKey");

-- AddForeignKey
ALTER TABLE "ClientService" ADD CONSTRAINT "ClientService_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Data migration: copy existing ProjectService rows onto their project's
-- ClientAccount. Projects with no clientAccountId (internal) are skipped. The
-- id is reused; ON CONFLICT guards the rare case of two projects mapping to the
-- same client + code.
INSERT INTO "ClientService" ("id", "clientAccountId", "code", "packageKey", "billingStatus", "lastPaidAt", "requestedByClient", "provisionedAt", "createdAt")
SELECT ps."id", p."clientAccountId", ps."code", ps."packageKey", ps."billingStatus", ps."lastPaidAt", ps."requestedByClient", ps."provisionedAt", ps."createdAt"
FROM "ProjectService" ps
JOIN "Project" p ON p."id" = ps."projectId"
WHERE p."clientAccountId" IS NOT NULL
ON CONFLICT ("clientAccountId", "code") DO NOTHING;

-- DropForeignKey + DropTable: retire ProjectService now that data is copied.
ALTER TABLE "ProjectService" DROP CONSTRAINT "ProjectService_projectId_fkey";
DROP TABLE "ProjectService";
