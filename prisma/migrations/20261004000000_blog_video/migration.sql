-- CreateTable
CREATE TABLE "BlogVideo" (
    "id" TEXT NOT NULL,
    "blogPostId" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "template" TEXT,
    "tokenHash" TEXT,
    "tokenExpiresAt" TIMESTAMP(3),
    "photoIds" JSONB NOT NULL,
    "driveFileId" TEXT,
    "driveUrl" TEXT,
    "thumbDriveFileId" TEXT,
    "title" TEXT,
    "caption" TEXT,
    "hashtags" JSONB,
    "notes" TEXT,
    "error" TEXT,
    "wpMediaId" INTEGER,
    "wpUrl" TEXT,
    "posterWpUrl" TEXT,
    "requestedById" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BlogVideo_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BlogVideo_blogPostId_key" ON "BlogVideo"("blogPostId");

-- CreateIndex
CREATE INDEX "BlogVideo_clientAccountId_idx" ON "BlogVideo"("clientAccountId");

-- AddForeignKey
ALTER TABLE "BlogVideo" ADD CONSTRAINT "BlogVideo_blogPostId_fkey" FOREIGN KEY ("blogPostId") REFERENCES "BlogPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;
