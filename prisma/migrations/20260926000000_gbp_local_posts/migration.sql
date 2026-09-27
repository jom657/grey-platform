-- CreateEnum
CREATE TYPE "GbpPostState" AS ENUM ('QUEUED', 'PUBLISHED', 'FAILED', 'DISCARDED');

-- AlterTable
ALTER TABLE "GbpAutomationConfig" ADD COLUMN     "nextPostAt" TIMESTAMP(3),
ADD COLUMN     "postAutoPublish" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "postCadence" TEXT NOT NULL DEFAULT 'WEEKLY',
ADD COLUMN     "postContentStrategy" TEXT NOT NULL DEFAULT 'PROFILE_ANGLES',
ADD COLUMN     "postCtaType" TEXT NOT NULL DEFAULT 'LEARN_MORE',
ADD COLUMN     "postCtaUrl" TEXT,
ADD COLUMN     "postDriveFolderId" TEXT,
ADD COLUMN     "postInstructions" TEXT,
ADD COLUMN     "postTopics" JSONB,
ADD COLUMN     "postUsedImageFileIds" JSONB,
ADD COLUMN     "postsEnabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "GbpPost" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "locationName" TEXT NOT NULL,
    "status" "GbpPostState" NOT NULL DEFAULT 'QUEUED',
    "body" TEXT NOT NULL,
    "angle" TEXT,
    "contentStrategy" TEXT NOT NULL,
    "ctaType" TEXT,
    "ctaUrl" TEXT,
    "imageDriveFileId" TEXT,
    "imageUrl" TEXT,
    "imageSource" TEXT,
    "googlePostName" TEXT,
    "publishedAt" TIMESTAMP(3),
    "publishedByUserId" TEXT,
    "autoPublished" BOOLEAN NOT NULL DEFAULT false,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GbpPost_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "GbpPost_clientAccountId_status_idx" ON "GbpPost"("clientAccountId", "status");

-- CreateIndex
CREATE INDEX "GbpPost_clientAccountId_createdAt_idx" ON "GbpPost"("clientAccountId", "createdAt");

-- AddForeignKey
ALTER TABLE "GbpPost" ADD CONSTRAINT "GbpPost_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

