-- CreateEnum
CREATE TYPE "AgentChatRole" AS ENUM ('USER', 'ASSISTANT');

-- CreateEnum
CREATE TYPE "AgentRunStatus" AS ENUM ('QUEUED', 'RUNNING', 'DONE', 'FAILED', 'STOPPED');

-- AlterTable
ALTER TABLE "Agency" ADD COLUMN "agentMonthlyRunCap" INTEGER;

-- AlterTable
ALTER TABLE "AgentDeliverable" ADD COLUMN "messageId" TEXT;

-- AlterTable
ALTER TABLE "AgentProposal" ADD COLUMN "messageId" TEXT;

-- AlterTable
ALTER TABLE "SystemSettings" ADD COLUMN "agentDefaultMonthlyRunCap" INTEGER NOT NULL DEFAULT 200,
ADD COLUMN "agentsLaunched" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "AgentChat" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "clientAccountId" TEXT,
    "agentKey" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "sidecarSessionId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgentChat_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentChatMessage" (
    "id" TEXT NOT NULL,
    "chatId" TEXT NOT NULL,
    "role" "AgentChatRole" NOT NULL,
    "content" TEXT NOT NULL DEFAULT '',
    "toolEvents" JSONB NOT NULL DEFAULT '[]',
    "status" "AgentRunStatus",
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "error" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentChatMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentFile" (
    "id" TEXT NOT NULL,
    "chatId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "mimeType" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentUsage" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "runs" INTEGER NOT NULL DEFAULT 0,
    "runSeconds" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgentUsage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AgentChat_agencyId_agentKey_updatedAt_idx" ON "AgentChat"("agencyId", "agentKey", "updatedAt");

-- CreateIndex
CREATE INDEX "AgentChat_clientAccountId_agentKey_updatedAt_idx" ON "AgentChat"("clientAccountId", "agentKey", "updatedAt");

-- CreateIndex
CREATE INDEX "AgentChat_clientAccountId_agencyId_idx" ON "AgentChat"("clientAccountId", "agencyId");

-- CreateIndex
CREATE INDEX "AgentChatMessage_chatId_createdAt_idx" ON "AgentChatMessage"("chatId", "createdAt");

-- CreateIndex
CREATE INDEX "AgentChatMessage_status_startedAt_idx" ON "AgentChatMessage"("status", "startedAt");

-- CreateIndex
CREATE INDEX "AgentFile_chatId_name_idx" ON "AgentFile"("chatId", "name");

-- CreateIndex
CREATE INDEX "AgentFile_messageId_idx" ON "AgentFile"("messageId");

-- CreateIndex
CREATE UNIQUE INDEX "AgentUsage_agencyId_month_key" ON "AgentUsage"("agencyId", "month");

-- CreateIndex
CREATE INDEX "AgentDeliverable_messageId_idx" ON "AgentDeliverable"("messageId");

-- CreateIndex
CREATE INDEX "AgentProposal_messageId_idx" ON "AgentProposal"("messageId");

-- AddForeignKey
ALTER TABLE "AgentChat" ADD CONSTRAINT "AgentChat_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentChat" ADD CONSTRAINT "AgentChat_clientAccountId_agencyId_fkey" FOREIGN KEY ("clientAccountId", "agencyId") REFERENCES "ClientAccount"("id", "agencyId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentChatMessage" ADD CONSTRAINT "AgentChatMessage_chatId_fkey" FOREIGN KEY ("chatId") REFERENCES "AgentChat"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentFile" ADD CONSTRAINT "AgentFile_chatId_fkey" FOREIGN KEY ("chatId") REFERENCES "AgentChat"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentFile" ADD CONSTRAINT "AgentFile_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "AgentChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;
