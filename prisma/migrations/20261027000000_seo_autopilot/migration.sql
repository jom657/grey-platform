-- CreateEnum
CREATE TYPE "SeoFixType" AS ENUM ('TITLE_META', 'SCHEMA', 'REFRESH', 'CHECK_INDEXING');

-- CreateEnum
CREATE TYPE "SeoFixStatus" AS ENUM ('OPEN', 'DONE', 'SKIPPED');

-- CreateEnum
CREATE TYPE "SeoSkipReason" AS ENUM ('WRONG_SERVICE', 'CLIENT_SAID_NO', 'ALREADY_HANDLED', 'BAD_SUGGESTION', 'OTHER');

-- CreateEnum
CREATE TYPE "SeoLiveCheck" AS ENUM ('PENDING', 'LIVE', 'NOT_FOUND');

-- CreateEnum
CREATE TYPE "SeoScanStatus" AS ENUM ('RUNNING', 'DONE', 'FAILED');

-- CreateEnum
CREATE TYPE "SeoScanKind" AS ENUM ('SCAN', 'REGENERATE');

-- CreateEnum
CREATE TYPE "SeoScanTrigger" AS ENUM ('WEEKLY', 'MANUAL');

-- AlterTable
ALTER TABLE "SystemSettings" ADD COLUMN     "seoAutopilotDailyRunCap" INTEGER NOT NULL DEFAULT 40;

-- CreateTable
CREATE TABLE "SeoFixConfig" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "cap" INTEGER NOT NULL DEFAULT 5,
    "lastScanAt" TIMESTAMP(3),
    "unreadablePages" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SeoFixConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SeoScan" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "kind" "SeoScanKind" NOT NULL DEFAULT 'SCAN',
    "trigger" "SeoScanTrigger" NOT NULL DEFAULT 'MANUAL',
    "types" "SeoFixType"[],
    "status" "SeoScanStatus" NOT NULL DEFAULT 'RUNNING',
    "candidates" JSONB,
    "message" TEXT,
    "ranAgent" BOOLEAN NOT NULL DEFAULT false,
    "submitAttempts" INTEGER NOT NULL DEFAULT 0,
    "fixId" TEXT,
    "createdById" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "SeoScan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SeoFix" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "scanId" TEXT NOT NULL,
    "type" "SeoFixType" NOT NULL,
    "status" "SeoFixStatus" NOT NULL DEFAULT 'OPEN',
    "pageUrl" TEXT NOT NULL,
    "pageUrlRaw" TEXT NOT NULL,
    "query" TEXT,
    "evidence" JSONB NOT NULL,
    "current" JSONB NOT NULL,
    "draft" JSONB NOT NULL,
    "history" JSONB NOT NULL DEFAULT '[]',
    "expectedGain" INTEGER NOT NULL DEFAULT 0,
    "gainLabel" TEXT,
    "plugin" TEXT,
    "skipReason" "SeoSkipReason",
    "skipNote" TEXT,
    "doneById" TEXT,
    "doneAt" TIMESTAMP(3),
    "liveCheck" "SeoLiveCheck",
    "liveCheckedAt" TIMESTAMP(3),
    "liveCheckTries" INTEGER NOT NULL DEFAULT 0,
    "baseline" JSONB,
    "result" JSONB,
    "measuredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SeoFix_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SeoFixConfig_clientAccountId_key" ON "SeoFixConfig"("clientAccountId");

-- CreateIndex
CREATE INDEX "SeoScan_clientAccountId_startedAt_idx" ON "SeoScan"("clientAccountId", "startedAt");

-- CreateIndex
CREATE INDEX "SeoScan_startedAt_idx" ON "SeoScan"("startedAt");

-- CreateIndex
CREATE INDEX "SeoFix_clientAccountId_status_idx" ON "SeoFix"("clientAccountId", "status");

-- CreateIndex
CREATE INDEX "SeoFix_clientAccountId_pageUrl_type_idx" ON "SeoFix"("clientAccountId", "pageUrl", "type");

-- CreateIndex
CREATE INDEX "SeoFix_status_doneAt_idx" ON "SeoFix"("status", "doneAt");

-- AddForeignKey
ALTER TABLE "SeoFixConfig" ADD CONSTRAINT "SeoFixConfig_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SeoScan" ADD CONSTRAINT "SeoScan_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SeoFix" ADD CONSTRAINT "SeoFix_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SeoFix" ADD CONSTRAINT "SeoFix_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "SeoScan"("id") ON DELETE CASCADE ON UPDATE CASCADE;
