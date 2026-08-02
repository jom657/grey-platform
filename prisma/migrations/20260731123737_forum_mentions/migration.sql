-- CreateEnum
CREATE TYPE "ScheduledScope" AS ENUM ('SINGLE_CLIENT', 'ALL_ACTIVE_CLIENTS');

-- AlterTable
ALTER TABLE "ScheduledSkill" ADD COLUMN     "digestChannel" TEXT,
ADD COLUMN     "postDigest" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "targetScope" "ScheduledScope" NOT NULL DEFAULT 'SINGLE_CLIENT',
ALTER COLUMN "clientId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "SystemSettings" ADD COLUMN     "defaultSerpProvider" TEXT NOT NULL DEFAULT 'MCP_SCRAPER';

-- CreateTable
CREATE TABLE "ForumMention" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "threadUrl" TEXT NOT NULL,
    "snippet" TEXT NOT NULL,
    "service" TEXT,
    "city" TEXT,
    "query" TEXT,
    "foundAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "respondedAt" TIMESTAMP(3),
    "taskId" TEXT,

    CONSTRAINT "ForumMention_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ForumMention_clientAccountId_foundAt_idx" ON "ForumMention"("clientAccountId", "foundAt");

-- CreateIndex
CREATE UNIQUE INDEX "ForumMention_clientAccountId_threadUrl_key" ON "ForumMention"("clientAccountId", "threadUrl");

-- AddForeignKey
ALTER TABLE "ForumMention" ADD CONSTRAINT "ForumMention_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
