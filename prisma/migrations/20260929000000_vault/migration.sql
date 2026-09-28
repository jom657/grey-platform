-- CreateEnum
CREATE TYPE "VaultScope" AS ENUM ('CLIENT', 'AGENCY_COMPANY', 'AGENCY_TOOLS');

-- CreateEnum
CREATE TYPE "VaultAction" AS ENUM ('CREATE', 'UPDATE', 'REVEAL', 'UNLINK', 'MOVE');

-- AlterTable
ALTER TABLE "OverviewCredential" ADD COLUMN     "vaultItemId" TEXT;

-- CreateTable
CREATE TABLE "VaultCollection" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "vaultCollectionId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VaultCollection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VaultEntry" (
    "id" TEXT NOT NULL,
    "scope" "VaultScope" NOT NULL,
    "clientAccountId" TEXT,
    "collectionName" TEXT NOT NULL,
    "vaultItemId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "url" TEXT,
    "username" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VaultEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VaultAudit" (
    "id" TEXT NOT NULL,
    "action" "VaultAction" NOT NULL,
    "vaultItemId" TEXT,
    "collectionName" TEXT,
    "userId" TEXT,
    "role" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "projectId" TEXT,
    "sectionKey" TEXT,
    "rowId" TEXT,
    "vaultEntryId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VaultAudit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "VaultCollection_clientAccountId_key" ON "VaultCollection"("clientAccountId");

-- CreateIndex
CREATE INDEX "VaultEntry_clientAccountId_idx" ON "VaultEntry"("clientAccountId");

-- CreateIndex
CREATE INDEX "VaultEntry_scope_idx" ON "VaultEntry"("scope");

-- CreateIndex
CREATE INDEX "VaultAudit_createdAt_idx" ON "VaultAudit"("createdAt");

-- CreateIndex
CREATE INDEX "VaultAudit_userId_action_createdAt_idx" ON "VaultAudit"("userId", "action", "createdAt");

-- AddForeignKey
ALTER TABLE "VaultCollection" ADD CONSTRAINT "VaultCollection_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VaultEntry" ADD CONSTRAINT "VaultEntry_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

