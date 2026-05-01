-- AlterTable
ALTER TABLE "SystemSettings" ADD COLUMN     "defaultLlmModel" TEXT NOT NULL DEFAULT 'claude-haiku-4-5-20251001',
ADD COLUMN     "defaultLlmProvider" "AiProvider" NOT NULL DEFAULT 'ANTHROPIC';
