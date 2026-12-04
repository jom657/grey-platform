-- AlterTable
ALTER TABLE "BlogPost" ADD COLUMN     "driveDeliveredAt" TIMESTAMP(3),
ADD COLUMN     "driveDocId" TEXT,
ADD COLUMN     "driveError" TEXT,
ADD COLUMN     "driveFolderId" TEXT;

-- AlterTable
ALTER TABLE "BlogAutomationConfig" ADD COLUMN     "deliverToDrive" BOOLEAN NOT NULL DEFAULT false;
