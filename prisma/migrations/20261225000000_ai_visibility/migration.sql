-- CreateEnum
CREATE TYPE "AiVisibilityTrigger" AS ENUM ('SCHEDULED', 'MANUAL');

-- CreateEnum
CREATE TYPE "AiVisibilityStatus" AS ENUM ('RUNNING', 'DONE', 'FAILED');

-- CreateTable
CREATE TABLE "AiVisibilityRun" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "trigger" "AiVisibilityTrigger" NOT NULL,
    "status" "AiVisibilityStatus" NOT NULL DEFAULT 'RUNNING',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "answers" INTEGER NOT NULL DEFAULT 0,
    "found" INTEGER NOT NULL DEFAULT 0,
    "score" DOUBLE PRECISION,
    "results" JSONB,
    "costUsd" DOUBLE PRECISION,
    "error" TEXT,
    "createdById" TEXT,

    CONSTRAINT "AiVisibilityRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AiVisibilityRun_clientAccountId_startedAt_idx" ON "AiVisibilityRun"("clientAccountId", "startedAt");

-- AddForeignKey
ALTER TABLE "AiVisibilityRun" ADD CONSTRAINT "AiVisibilityRun_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
