-- AlterEnum
ALTER TYPE "LsaMessageSource" ADD VALUE 'CALL';

-- AlterTable
ALTER TABLE "LsaLead" ADD COLUMN     "callCategory" TEXT,
ADD COLUMN     "callSummary" TEXT;

-- AlterTable
ALTER TABLE "LsaMessage" ADD COLUMN     "callDurationMillis" INTEGER,
ADD COLUMN     "callRecordingUrl" TEXT;

