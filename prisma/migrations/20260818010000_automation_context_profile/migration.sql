-- AlterTable
ALTER TABLE "Automation" ADD COLUMN     "contextProfile" JSONB;

-- AlterTable
ALTER TABLE "SkillRun" ADD COLUMN     "automationId" TEXT;

-- CreateIndex
CREATE INDEX "SkillRun_automationId_idx" ON "SkillRun"("automationId");

-- AddForeignKey
ALTER TABLE "SkillRun" ADD CONSTRAINT "SkillRun_automationId_fkey" FOREIGN KEY ("automationId") REFERENCES "Automation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
