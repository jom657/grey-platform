-- Approved agent actions (W3): action proposals, large files, image cap, scheduled GBP posts, client social posts.
-- Additive only. New enum values are not used elsewhere in this file.

-- AlterEnum
ALTER TYPE "AgentProposalKind" ADD VALUE IF NOT EXISTS 'ACTION';
ALTER TYPE "AgentProposalStatus" ADD VALUE IF NOT EXISTS 'RUNNING';
ALTER TYPE "AgentProposalStatus" ADD VALUE IF NOT EXISTS 'DONE';
ALTER TYPE "AgentProposalStatus" ADD VALUE IF NOT EXISTS 'FAILED';
ALTER TYPE "GbpPostState" ADD VALUE IF NOT EXISTS 'SCHEDULED';
ALTER TYPE "SeoScanKind" ADD VALUE IF NOT EXISTS 'AGENT';

-- CreateEnum
CREATE TYPE "ClientSocialPostStatus" AS ENUM ('QUEUED', 'SCHEDULED', 'PUBLISHING', 'PUBLISHED', 'PARTIAL', 'FAILED', 'CANCELLED');

-- AlterTable
ALTER TABLE "AgentProposal" ADD COLUMN "actionKind" TEXT,
ADD COLUMN "version" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "targetId" TEXT,
ADD COLUMN "resultUrl" TEXT,
ADD COLUMN "resultNote" TEXT,
ADD COLUMN "error" TEXT,
ADD COLUMN "errorDetail" TEXT,
ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "approval" JSONB,
ADD COLUMN "startedAt" TIMESTAMP(3),
ADD COLUMN "finishedAt" TIMESTAMP(3),
ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "AgentChatMessage" ADD COLUMN "largeFiles" JSONB NOT NULL DEFAULT '[]';

ALTER TABLE "AgentUsage" ADD COLUMN "images" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "SystemSettings" ADD COLUMN "agentDefaultMonthlyImageCap" INTEGER NOT NULL DEFAULT 100;

ALTER TABLE "Agency" ADD COLUMN "agentMonthlyImageCap" INTEGER;

ALTER TABLE "GbpPost" ADD COLUMN "scheduledFor" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "ClientSocialPost" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "via" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "link" TEXT,
    "channels" "SocialChannel"[],
    "imageDriveFileId" TEXT,
    "scheduledFor" TIMESTAMP(3),
    "status" "ClientSocialPostStatus" NOT NULL DEFAULT 'QUEUED',
    "results" JSONB NOT NULL DEFAULT '[]',
    "externalId" TEXT,
    "error" TEXT,
    "source" TEXT NOT NULL DEFAULT 'portal',
    "createdById" TEXT,
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientSocialPost_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AgentProposal_status_startedAt_idx" ON "AgentProposal"("status", "startedAt");

CREATE INDEX "GbpPost_status_scheduledFor_idx" ON "GbpPost"("status", "scheduledFor");

CREATE INDEX "ClientSocialPost_clientAccountId_status_idx" ON "ClientSocialPost"("clientAccountId", "status");

CREATE INDEX "ClientSocialPost_status_scheduledFor_idx" ON "ClientSocialPost"("status", "scheduledFor");

-- AddForeignKey
ALTER TABLE "ClientSocialPost" ADD CONSTRAINT "ClientSocialPost_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
