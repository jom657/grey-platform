-- CreateEnum
CREATE TYPE "AgentDeliverableKind" AS ENUM ('BLOG_POST', 'PAGE', 'AD_COPY', 'AUDIT', 'PLAN', 'SOCIAL', 'OTHER');

-- CreateEnum
CREATE TYPE "AgentProposalKind" AS ENUM ('BRAIN_UPDATE', 'TASK');

-- CreateEnum
CREATE TYPE "AgentProposalStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DISMISSED');

-- CreateTable
CREATE TABLE "AgentDeliverable" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "chatId" TEXT NOT NULL,
    "agentKey" TEXT NOT NULL,
    "kind" "AgentDeliverableKind" NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "files" JSONB NOT NULL DEFAULT '[]',
    "driveFileId" TEXT,
    "wordpressPostId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentDeliverable_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentProposal" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "chatId" TEXT NOT NULL,
    "agentKey" TEXT NOT NULL,
    "kind" "AgentProposalKind" NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "AgentProposalStatus" NOT NULL DEFAULT 'PENDING',
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentProposal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentToolCall" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "clientAccountId" TEXT,
    "chatId" TEXT NOT NULL,
    "agentKey" TEXT NOT NULL,
    "tool" TEXT NOT NULL,
    "ok" BOOLEAN NOT NULL,
    "ms" INTEGER NOT NULL,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentToolCall_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AgentDeliverable_clientAccountId_createdAt_idx" ON "AgentDeliverable"("clientAccountId", "createdAt");

-- CreateIndex
CREATE INDEX "AgentDeliverable_chatId_idx" ON "AgentDeliverable"("chatId");

-- CreateIndex
CREATE INDEX "AgentProposal_clientAccountId_status_idx" ON "AgentProposal"("clientAccountId", "status");

-- CreateIndex
CREATE INDEX "AgentProposal_chatId_idx" ON "AgentProposal"("chatId");

-- CreateIndex
CREATE INDEX "AgentToolCall_agencyId_createdAt_idx" ON "AgentToolCall"("agencyId", "createdAt");

-- AddForeignKey
ALTER TABLE "AgentDeliverable" ADD CONSTRAINT "AgentDeliverable_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentProposal" ADD CONSTRAINT "AgentProposal_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
