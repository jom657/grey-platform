-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "BlogPostStatus" ADD VALUE 'CLIENT_REVIEW';
ALTER TYPE "BlogPostStatus" ADD VALUE 'CHANGES_REQUESTED';
ALTER TYPE "BlogPostStatus" ADD VALUE 'APPROVED';

-- AlterTable
ALTER TABLE "BlogPost" ADD COLUMN     "clientDecidedById" TEXT,
ADD COLUMN     "clientDecision" TEXT,
ADD COLUMN     "clientDecisionAt" TIMESTAMP(3),
ADD COLUMN     "clientFeedback" TEXT,
ADD COLUMN     "sharedWithClientAt" TIMESTAMP(3);
