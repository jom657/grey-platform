-- CreateEnum
CREATE TYPE "BlogCadence" AS ENUM ('WEEKLY', 'BIWEEKLY', 'MONTHLY');

-- CreateEnum
CREATE TYPE "BlogPostStatus" AS ENUM ('PENDING_APPROVAL', 'PUBLISHING', 'PUBLISHED', 'PARTIAL', 'FAILED', 'REJECTED');

-- CreateEnum
CREATE TYPE "BlogTopicSource" AS ENUM ('QUEUED', 'AGENT');

-- CreateEnum
CREATE TYPE "BlogTopicStatus" AS ENUM ('QUEUED', 'USED');

-- CreateEnum
CREATE TYPE "SocialChannel" AS ENUM ('GBP', 'FACEBOOK', 'INSTAGRAM', 'LINKEDIN', 'X', 'PINTEREST');

-- CreateEnum
CREATE TYPE "SocialPostStatus" AS ENUM ('PENDING', 'PUBLISHED', 'FAILED', 'SKIPPED', 'MANUAL');

-- CreateTable
CREATE TABLE "BlogAutomationConfig" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "cadence" "BlogCadence" NOT NULL DEFAULT 'MONTHLY',
    "nextDueAt" TIMESTAMP(3),
    "autoPublish" BOOLEAN NOT NULL DEFAULT false,
    "channels" "SocialChannel"[] DEFAULT ARRAY['GBP']::"SocialChannel"[],
    "wpSiteUrl" TEXT,
    "wpUsername" TEXT,
    "wpAppPasswordEnc" TEXT,
    "wpCategoryId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BlogAutomationConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BlogTopic" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "keyword" TEXT,
    "notes" TEXT,
    "position" INTEGER NOT NULL,
    "status" "BlogTopicStatus" NOT NULL DEFAULT 'QUEUED',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BlogTopic_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BlogPost" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "topicId" TEXT,
    "topicSource" "BlogTopicSource" NOT NULL,
    "topic" TEXT NOT NULL,
    "keyword" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "metaDescription" TEXT NOT NULL,
    "html" TEXT NOT NULL,
    "imageSource" TEXT,
    "imageDriveFileId" TEXT,
    "imagePrompt" TEXT,
    "status" "BlogPostStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
    "wpPostId" INTEGER,
    "wpUrl" TEXT,
    "error" TEXT,
    "warning" TEXT,
    "note" TEXT,
    "approvedById" TEXT,
    "autoPublished" BOOLEAN NOT NULL DEFAULT false,
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BlogPost_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SocialPost" (
    "id" TEXT NOT NULL,
    "blogPostId" TEXT NOT NULL,
    "channel" "SocialChannel" NOT NULL,
    "text" TEXT NOT NULL,
    "status" "SocialPostStatus" NOT NULL DEFAULT 'PENDING',
    "externalId" TEXT,
    "url" TEXT,
    "error" TEXT,
    "publishedAt" TIMESTAMP(3),

    CONSTRAINT "SocialPost_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BlogAutomationConfig_clientAccountId_key" ON "BlogAutomationConfig"("clientAccountId");

-- CreateIndex
CREATE INDEX "BlogTopic_clientAccountId_status_position_idx" ON "BlogTopic"("clientAccountId", "status", "position");

-- CreateIndex
CREATE INDEX "BlogPost_clientAccountId_createdAt_idx" ON "BlogPost"("clientAccountId", "createdAt");

-- CreateIndex
CREATE INDEX "BlogPost_status_idx" ON "BlogPost"("status");

-- CreateIndex
CREATE UNIQUE INDEX "SocialPost_blogPostId_channel_key" ON "SocialPost"("blogPostId", "channel");

-- AddForeignKey
ALTER TABLE "BlogAutomationConfig" ADD CONSTRAINT "BlogAutomationConfig_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BlogTopic" ADD CONSTRAINT "BlogTopic_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BlogPost" ADD CONSTRAINT "BlogPost_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialPost" ADD CONSTRAINT "SocialPost_blogPostId_fkey" FOREIGN KEY ("blogPostId") REFERENCES "BlogPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;
