-- CreateEnum
CREATE TYPE "EmailReplyStatus" AS ENUM ('DRAFTING', 'READY', 'SENDING', 'SENT', 'DISCARDED', 'SUPERSEDED', 'FAILED');

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "sourceKind" TEXT;

-- CreateTable
CREATE TABLE "EmailReply" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "status" "EmailReplyStatus" NOT NULL DEFAULT 'DRAFTING',
    "to" TEXT[],
    "cc" TEXT[],
    "subject" TEXT NOT NULL DEFAULT '',
    "body" TEXT NOT NULL DEFAULT '',
    "flags" JSONB,
    "note" TEXT,
    "error" TEXT,
    "inReplyToMessageId" TEXT,
    "sentMessageId" TEXT,
    "createdById" TEXT,
    "sentById" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmailReply_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EmailReply_taskId_createdAt_idx" ON "EmailReply"("taskId", "createdAt");

-- AddForeignKey
ALTER TABLE "EmailReply" ADD CONSTRAINT "EmailReply_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;
