-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "magnetClientId" INTEGER;

-- CreateIndex
CREATE INDEX "Project_magnetClientId_idx" ON "Project"("magnetClientId");
