-- CreateEnum
CREATE TYPE "BlogResearchStatus" AS ENUM ('PENDING_APPROVAL', 'APPROVED', 'REJECTED');

-- AlterEnum
ALTER TYPE "BlogTopicSource" ADD VALUE 'RESEARCH';

-- AlterTable
ALTER TABLE "BlogAutomationConfig" ADD COLUMN     "location" TEXT,
ADD COLUMN     "manualMode" TEXT,
ADD COLUMN     "manualSeedTopic" TEXT,
ADD COLUMN     "researchRemindedAt" TIMESTAMP(3),
ADD COLUMN     "seoSheetId" TEXT;

-- AlterTable
ALTER TABLE "BlogTopic" ADD COLUMN     "aiOverview" JSONB,
ADD COLUMN     "angle" TEXT,
ADD COLUMN     "currentRank" DOUBLE PRECISION,
ADD COLUMN     "paa" JSONB,
ADD COLUMN     "researchId" TEXT,
ADD COLUMN     "serpScore" INTEGER,
ADD COLUMN     "sheetRow" INTEGER,
ADD COLUMN     "source" "BlogTopicSource" NOT NULL DEFAULT 'QUEUED';

-- CreateTable
CREATE TABLE "BlogKeywordResearch" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "status" "BlogResearchStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
    "seedTopic" TEXT,
    "location" TEXT NOT NULL,
    "rows" JSONB NOT NULL,
    "summary" JSONB NOT NULL,
    "notes" TEXT,
    "rejectNote" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "steps" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BlogKeywordResearch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BlogKeywordResearch_clientAccountId_createdAt_idx" ON "BlogKeywordResearch"("clientAccountId", "createdAt");

-- CreateIndex
CREATE INDEX "BlogKeywordResearch_status_idx" ON "BlogKeywordResearch"("status");

-- AddForeignKey
ALTER TABLE "BlogKeywordResearch" ADD CONSTRAINT "BlogKeywordResearch_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
