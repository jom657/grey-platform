-- Tools -> Content: runs started from the page, and the topic a manual run must write.
CREATE TYPE "BlogContentRunKind" AS ENUM ('WRITE_TOPIC', 'WRITE_NEXT', 'WRITE_LOCAL', 'RESEARCH');
CREATE TYPE "BlogContentRunStatus" AS ENUM ('RUNNING', 'DONE', 'FAILED');

ALTER TABLE "BlogAutomationConfig" ADD COLUMN "manualTopicId" TEXT;

CREATE TABLE "BlogContentRun" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "kind" "BlogContentRunKind" NOT NULL,
    "topicId" TEXT,
    "previousTopicStatus" "BlogTopicStatus",
    "seed" TEXT,
    "label" TEXT NOT NULL,
    "status" "BlogContentRunStatus" NOT NULL DEFAULT 'RUNNING',
    "message" TEXT,
    "blogPostId" TEXT,
    "researchId" TEXT,
    "startedById" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "dismissedAt" TIMESTAMP(3),

    CONSTRAINT "BlogContentRun_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "BlogContentRun_status_startedAt_idx" ON "BlogContentRun"("status", "startedAt");
CREATE INDEX "BlogContentRun_clientAccountId_idx" ON "BlogContentRun"("clientAccountId");

ALTER TABLE "BlogContentRun" ADD CONSTRAINT "BlogContentRun_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- One running run per client: the guard against double clicks and two people clicking.
CREATE UNIQUE INDEX "BlogContentRun_one_running_key" ON "BlogContentRun"("clientAccountId") WHERE "status" = 'RUNNING';
