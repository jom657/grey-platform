-- AlterTable
ALTER TABLE "Subproject" ADD COLUMN     "isEmailTasks" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "sourceFromEmail" TEXT,
ADD COLUMN     "sourceMessageId" TEXT,
ADD COLUMN     "sourceThreadId" TEXT,
ADD COLUMN     "sourceUrl" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Task_sourceThreadId_key" ON "Task"("sourceThreadId");
