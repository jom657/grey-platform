-- CreateEnum
CREATE TYPE "UsageOrigin" AS ENUM ('AGENTS_TAB', 'PROJECT_TAB');

-- CreateEnum
CREATE TYPE "ClientUpdateStatus" AS ENUM ('SENT', 'FAILED');

-- AlterTable
ALTER TABLE "AgentMessage" ADD COLUMN     "origin" "UsageOrigin" NOT NULL DEFAULT 'AGENTS_TAB';

-- AlterTable
ALTER TABLE "Client" ADD COLUMN     "ccEmails" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "contactEmail" TEXT,
ADD COLUMN     "preferredChannel" TEXT NOT NULL DEFAULT 'EMAIL';

-- AlterTable
ALTER TABLE "SkillRun" ADD COLUMN     "origin" "UsageOrigin" NOT NULL DEFAULT 'AGENTS_TAB';

-- CreateTable
CREATE TABLE "ClientUpdate" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "triggeredById" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'EMAIL',
    "recipientEmail" TEXT NOT NULL,
    "ccEmails" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "subject" TEXT NOT NULL,
    "bodyMarkdown" TEXT NOT NULL,
    "bodyHtml" TEXT NOT NULL,
    "links" JSONB NOT NULL DEFAULT '[]',
    "attachmentRefs" JSONB NOT NULL DEFAULT '[]',
    "skillsUsed" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "scopeSince" TIMESTAMP(3),
    "status" "ClientUpdateStatus" NOT NULL,
    "errorMessage" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClientUpdate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClientUpdateTask" (
    "id" TEXT NOT NULL,
    "clientUpdateId" TEXT NOT NULL,
    "taskId" TEXT,
    "taskTitle" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "columnName" TEXT,
    "subtasksDone" INTEGER NOT NULL DEFAULT 0,
    "subtasksTotal" INTEGER NOT NULL DEFAULT 0,
    "completedSubtaskTitles" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "ClientUpdateTask_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ClientUpdate_projectId_createdAt_idx" ON "ClientUpdate"("projectId", "createdAt");

-- CreateIndex
CREATE INDEX "ClientUpdate_clientId_status_idx" ON "ClientUpdate"("clientId", "status");

-- CreateIndex
CREATE INDEX "ClientUpdateTask_taskId_idx" ON "ClientUpdateTask"("taskId");

-- CreateIndex
CREATE UNIQUE INDEX "ClientUpdateTask_clientUpdateId_taskId_key" ON "ClientUpdateTask"("clientUpdateId", "taskId");

-- AddForeignKey
ALTER TABLE "ClientUpdate" ADD CONSTRAINT "ClientUpdate_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientUpdate" ADD CONSTRAINT "ClientUpdate_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientUpdate" ADD CONSTRAINT "ClientUpdate_triggeredById_fkey" FOREIGN KEY ("triggeredById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientUpdateTask" ADD CONSTRAINT "ClientUpdateTask_clientUpdateId_fkey" FOREIGN KEY ("clientUpdateId") REFERENCES "ClientUpdate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientUpdateTask" ADD CONSTRAINT "ClientUpdateTask_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE SET NULL ON UPDATE CASCADE;
