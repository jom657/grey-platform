-- CreateEnum
CREATE TYPE "MonthlyReportStatus" AS ENUM ('DRAFT', 'PUBLISHED');

-- CreateTable
CREATE TABLE "ClientMonthlyReport" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "status" "MonthlyReportStatus" NOT NULL DEFAULT 'DRAFT',
    "content" JSONB NOT NULL,
    "aiDraftedAt" TIMESTAMP(3),
    "aiError" TEXT,
    "publishedAt" TIMESTAMP(3),
    "publishedById" TEXT,
    "sentAt" TIMESTAMP(3),
    "sentTo" TEXT[],
    "sendError" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientMonthlyReport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ClientMonthlyReport_clientAccountId_status_idx" ON "ClientMonthlyReport"("clientAccountId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ClientMonthlyReport_clientAccountId_month_key" ON "ClientMonthlyReport"("clientAccountId", "month");

-- AddForeignKey
ALTER TABLE "ClientMonthlyReport" ADD CONSTRAINT "ClientMonthlyReport_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
