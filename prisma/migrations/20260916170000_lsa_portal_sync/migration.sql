-- AlterTable
ALTER TABLE "LsaAutomationConfig" ADD COLUMN     "portalSyncEnabled" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "LsaLead" ADD COLUMN     "googleStatusSyncAction" TEXT,
ADD COLUMN     "googleStatusSyncError" TEXT,
ADD COLUMN     "googleStatusSyncState" TEXT NOT NULL DEFAULT 'NONE',
ADD COLUMN     "googleStatusSyncedAt" TIMESTAMP(3);
