-- CreateEnum
CREATE TYPE "AgencyPreviewEvent" AS ENUM ('START', 'STOP');

-- CreateTable
CREATE TABLE "AgencyPreviewAudit" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "adminUserId" TEXT NOT NULL,
    "event" "AgencyPreviewEvent" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgencyPreviewAudit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AgencyPreviewAudit_agencyId_createdAt_idx" ON "AgencyPreviewAudit"("agencyId", "createdAt");

-- CreateIndex
CREATE INDEX "AgencyPreviewAudit_adminUserId_createdAt_idx" ON "AgencyPreviewAudit"("adminUserId", "createdAt");
