-- AlterTable
ALTER TABLE "BlogAutomationConfig" ADD COLUMN     "manualRequestedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "BlogPost" ADD COLUMN     "manual" BOOLEAN NOT NULL DEFAULT false;
