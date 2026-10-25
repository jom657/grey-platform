-- AlterTable
ALTER TABLE "BlogVideo" ADD COLUMN     "pendingRunId" TEXT,
ADD COLUMN     "videoVersionId" TEXT;

-- AlterTable
ALTER TABLE "VideoProject" ADD COLUMN     "blogPostId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "VideoProject_blogPostId_key" ON "VideoProject"("blogPostId");

-- AddForeignKey
ALTER TABLE "VideoProject" ADD CONSTRAINT "VideoProject_blogPostId_fkey" FOREIGN KEY ("blogPostId") REFERENCES "BlogPost"("id") ON DELETE SET NULL ON UPDATE CASCADE;
