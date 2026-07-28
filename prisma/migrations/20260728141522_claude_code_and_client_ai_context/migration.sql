-- AlterEnum
ALTER TYPE "SkillType" ADD VALUE 'CLAUDE_CODE';

-- AlterTable
ALTER TABLE "ClientAccount" ADD COLUMN     "aiContext" TEXT;

-- AlterTable
ALTER TABLE "Skill" ADD COLUMN     "claudeCodeSkillName" TEXT;

-- AlterTable
ALTER TABLE "SkillRun" ADD COLUMN     "clientAccountId" TEXT,
ALTER COLUMN "clientId" DROP NOT NULL;

-- AddForeignKey
ALTER TABLE "SkillRun" ADD CONSTRAINT "SkillRun_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;
