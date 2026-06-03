-- CreateEnum
CREATE TYPE "ClientUpdateKind" AS ENUM ('BULK_PROGRESS', 'TASK_EMAIL');

-- AlterTable
ALTER TABLE "ClientUpdate" ADD COLUMN     "emailTemplateId" TEXT,
ADD COLUMN     "kind" "ClientUpdateKind" NOT NULL DEFAULT 'BULK_PROGRESS';

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "defaultEmailTemplateId" TEXT;

-- CreateTable
CREATE TABLE "EmailTemplate" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "subject" TEXT NOT NULL,
    "bodyMarkdown" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmailTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EmailTemplate_enabled_name_idx" ON "EmailTemplate"("enabled", "name");

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_defaultEmailTemplateId_fkey" FOREIGN KEY ("defaultEmailTemplateId") REFERENCES "EmailTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailTemplate" ADD CONSTRAINT "EmailTemplate_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientUpdate" ADD CONSTRAINT "ClientUpdate_emailTemplateId_fkey" FOREIGN KEY ("emailTemplateId") REFERENCES "EmailTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;
