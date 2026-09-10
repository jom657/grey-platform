-- AlterTable
ALTER TABLE "LsaLead" ADD COLUMN     "ratingConfidence" INTEGER,
ADD COLUMN     "ratingDismissedAt" TIMESTAMP(3),
ADD COLUMN     "ratingProposal" TEXT,
ADD COLUMN     "ratingProposedAt" TIMESTAMP(3),
ADD COLUMN     "ratingRationale" TEXT,
ADD COLUMN     "ratingReasonCategory" TEXT;

