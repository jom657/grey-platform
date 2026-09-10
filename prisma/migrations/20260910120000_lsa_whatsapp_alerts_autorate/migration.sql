-- AlterTable
ALTER TABLE "LsaAutomationConfig" ADD COLUMN     "autoRateEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "notifyWhatsapp" JSONB,
ADD COLUMN     "rateCallAnalysis" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "rateInstructions" TEXT,
ADD COLUMN     "rateMessageAnalysis" BOOLEAN NOT NULL DEFAULT true;

