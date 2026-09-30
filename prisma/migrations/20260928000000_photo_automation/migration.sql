-- CreateEnum
CREATE TYPE "PhotoCandidateStatus" AS ENUM ('PENDING_APPROVAL', 'PUBLISHING', 'PUBLISHED', 'PARTIAL', 'HELD', 'REJECTED_AI', 'REJECTED_TEAM', 'FAILED');

-- CreateEnum
CREATE TYPE "PhotoRejectReason" AS ENUM ('IDENTIFYING', 'NOT_WORK', 'LOW_QUALITY', 'DUPLICATE');

-- CreateTable
CREATE TABLE "PhotoAutomationConfig" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "autoPublish" BOOLEAN NOT NULL DEFAULT false,
    "maxPerRun" INTEGER NOT NULL DEFAULT 5,
    "photosFolderId" TEXT,
    "optimizedFolderId" TEXT,
    "geoPoints" JSONB,
    "wpSiteUrl" TEXT,
    "wpUsername" TEXT,
    "wpAppPasswordEnc" TEXT,
    "wpGalleryPageId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PhotoAutomationConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PhotoCandidate" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "sourceFileId" TEXT NOT NULL,
    "sourceName" TEXT,
    "status" "PhotoCandidateStatus" NOT NULL,
    "rejectReason" "PhotoRejectReason",
    "score" INTEGER,
    "runsHeld" INTEGER NOT NULL DEFAULT 0,
    "service" TEXT,
    "city" TEXT,
    "state" TEXT,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "filename" TEXT,
    "optimizedFileId" TEXT,
    "altText" TEXT,
    "caption" TEXT,
    "keywords" TEXT,
    "dHash" TEXT,
    "gbpLocationName" TEXT,
    "gbpMediaName" TEXT,
    "gbpError" TEXT,
    "wpMediaId" INTEGER,
    "wpUrl" TEXT,
    "wpError" TEXT,
    "error" TEXT,
    "usage" JSONB,
    "notes" TEXT,
    "autoPublished" BOOLEAN NOT NULL DEFAULT false,
    "decidedByUserId" TEXT,
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PhotoCandidate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PhotoAutomationConfig_clientAccountId_key" ON "PhotoAutomationConfig"("clientAccountId");

-- CreateIndex
CREATE INDEX "PhotoCandidate_clientAccountId_status_idx" ON "PhotoCandidate"("clientAccountId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "PhotoCandidate_clientAccountId_sourceFileId_key" ON "PhotoCandidate"("clientAccountId", "sourceFileId");

-- AddForeignKey
ALTER TABLE "PhotoAutomationConfig" ADD CONSTRAINT "PhotoAutomationConfig_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhotoCandidate" ADD CONSTRAINT "PhotoCandidate_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

