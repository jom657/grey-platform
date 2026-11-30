-- Public intake form and team review queue (grey-label platform, Phase 1 Task 8).

-- CreateEnum
CREATE TYPE "IntakeStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- AlterTable
ALTER TABLE "Agency" ADD COLUMN     "intakeOfferings" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "AgencyIntakeLink" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "rotatedAt" TIMESTAMP(3),

    CONSTRAINT "AgencyIntakeLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IntakeSubmission" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "status" "IntakeStatus" NOT NULL DEFAULT 'PENDING',
    "businessName" TEXT NOT NULL,
    "contactName" TEXT,
    "contactEmail" TEXT,
    "services" JSONB NOT NULL,
    "answers" JSONB NOT NULL,
    "duplicateOfOtherAgency" BOOLEAN NOT NULL DEFAULT false,
    "projectId" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "rejectReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IntakeSubmission_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AgencyIntakeLink_agencyId_key" ON "AgencyIntakeLink"("agencyId");

-- CreateIndex
CREATE UNIQUE INDEX "AgencyIntakeLink_tokenHash_key" ON "AgencyIntakeLink"("tokenHash");

-- CreateIndex
CREATE INDEX "IntakeSubmission_agencyId_status_idx" ON "IntakeSubmission"("agencyId", "status");

-- AddForeignKey
ALTER TABLE "AgencyIntakeLink" ADD CONSTRAINT "AgencyIntakeLink_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IntakeSubmission" ADD CONSTRAINT "IntakeSubmission_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE CASCADE ON UPDATE CASCADE;
