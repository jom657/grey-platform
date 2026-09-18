-- CreateEnum
CREATE TYPE "GbpReplyMode" AS ENUM ('MANUAL', 'AUTO_DRAFT', 'AUTO_POST');

-- CreateEnum
CREATE TYPE "GbpReplyState" AS ENUM ('NONE', 'DRAFTED', 'POSTED');

-- CreateTable
CREATE TABLE "GbpLocationLink" (
    "id" TEXT NOT NULL,
    "locationName" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "title" TEXT,
    "address" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GbpLocationLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GbpReviewRecord" (
    "id" TEXT NOT NULL,
    "reviewId" TEXT NOT NULL,
    "locationName" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "reviewer" TEXT NOT NULL,
    "starRating" INTEGER NOT NULL,
    "comment" TEXT,
    "reviewCreateTime" TIMESTAMP(3),
    "ownerReplyComment" TEXT,
    "ownerReplyUpdateTime" TIMESTAMP(3),
    "replyState" "GbpReplyState" NOT NULL DEFAULT 'NONE',
    "draftText" TEXT,
    "draftedAt" TIMESTAMP(3),
    "postedAt" TIMESTAMP(3),
    "postedByUserId" TEXT,
    "autoPosted" BOOLEAN NOT NULL DEFAULT false,
    "alertedAt" TIMESTAMP(3),
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GbpReviewRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GbpAutomationConfig" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "monitorEnabled" BOOLEAN NOT NULL DEFAULT false,
    "replyMode" "GbpReplyMode" NOT NULL DEFAULT 'MANUAL',
    "autoPostMinStars" INTEGER NOT NULL DEFAULT 4,
    "signature" TEXT,
    "replyInstructions" TEXT,
    "alertsEnabled" BOOLEAN NOT NULL DEFAULT true,
    "notifyDiscord" BOOLEAN NOT NULL DEFAULT false,
    "notifyInApp" BOOLEAN NOT NULL DEFAULT true,
    "notifyEmail" BOOLEAN NOT NULL DEFAULT false,
    "notifyWhatsapp" JSONB,
    "negativeThreshold" INTEGER NOT NULL DEFAULT 3,
    "timezone" TEXT NOT NULL DEFAULT 'America/New_York',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GbpAutomationConfig_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GbpLocationLink_locationName_key" ON "GbpLocationLink"("locationName");

-- CreateIndex
CREATE INDEX "GbpLocationLink_clientAccountId_idx" ON "GbpLocationLink"("clientAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "GbpReviewRecord_reviewId_key" ON "GbpReviewRecord"("reviewId");

-- CreateIndex
CREATE INDEX "GbpReviewRecord_clientAccountId_replyState_idx" ON "GbpReviewRecord"("clientAccountId", "replyState");

-- CreateIndex
CREATE INDEX "GbpReviewRecord_clientAccountId_starRating_idx" ON "GbpReviewRecord"("clientAccountId", "starRating");

-- CreateIndex
CREATE INDEX "GbpReviewRecord_clientAccountId_reviewCreateTime_idx" ON "GbpReviewRecord"("clientAccountId", "reviewCreateTime");

-- CreateIndex
CREATE UNIQUE INDEX "GbpAutomationConfig_clientAccountId_key" ON "GbpAutomationConfig"("clientAccountId");

-- CreateIndex
CREATE INDEX "GbpAutomationConfig_enabled_idx" ON "GbpAutomationConfig"("enabled");

-- AddForeignKey
ALTER TABLE "GbpLocationLink" ADD CONSTRAINT "GbpLocationLink_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GbpReviewRecord" ADD CONSTRAINT "GbpReviewRecord_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GbpAutomationConfig" ADD CONSTRAINT "GbpAutomationConfig_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
