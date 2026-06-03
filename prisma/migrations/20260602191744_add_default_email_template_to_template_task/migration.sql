-- AlterTable
ALTER TABLE "TemplateTask" ADD COLUMN     "defaultEmailTemplateId" TEXT;

-- AddForeignKey
ALTER TABLE "TemplateTask" ADD CONSTRAINT "TemplateTask_defaultEmailTemplateId_fkey" FOREIGN KEY ("defaultEmailTemplateId") REFERENCES "EmailTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;
