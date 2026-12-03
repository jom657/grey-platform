-- AlterTable
ALTER TABLE "ClientAccount" ADD COLUMN     "unusedServices" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "PlatformIssue" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "agencyId" TEXT,
    "clientAccountId" TEXT,
    "subjectKey" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "fixHref" TEXT,
    "adminOnlyFix" BOOLEAN NOT NULL DEFAULT false,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL,
    "resolvedAt" TIMESTAMP(3),
    "lastAlertedAt" TIMESTAMP(3),

    CONSTRAINT "PlatformIssue_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PlatformIssue_subjectKey_key" ON "PlatformIssue"("subjectKey");

-- CreateIndex
CREATE INDEX "PlatformIssue_resolvedAt_agencyId_idx" ON "PlatformIssue"("resolvedAt", "agencyId");
