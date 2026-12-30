-- Our team's website builds (the Websites page). Platform-only tables.

-- CreateTable
CREATE TABLE "WebsiteBuild" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "stage" TEXT,
    "stagingUrl" TEXT,
    "sessionId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WebsiteBuild_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebsiteMessage" (
    "id" TEXT NOT NULL,
    "buildId" TEXT NOT NULL,
    "role" "AgentChatRole" NOT NULL,
    "content" TEXT NOT NULL DEFAULT '',
    "toolEvents" JSONB NOT NULL DEFAULT '[]',
    "status" "AgentRunStatus",
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "error" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "cacheReadTokens" INTEGER,
    "cacheWriteTokens" INTEGER,
    "costUsd" DOUBLE PRECISION,
    "numTurns" INTEGER,

    CONSTRAINT "WebsiteMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebsiteFile" (
    "id" TEXT NOT NULL,
    "buildId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "mimeType" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WebsiteFile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WebsiteBuild_agencyId_updatedAt_idx" ON "WebsiteBuild"("agencyId", "updatedAt");

-- CreateIndex
CREATE INDEX "WebsiteBuild_clientAccountId_agencyId_idx" ON "WebsiteBuild"("clientAccountId", "agencyId");

-- CreateIndex
CREATE INDEX "WebsiteBuild_slug_idx" ON "WebsiteBuild"("slug");

-- CreateIndex
CREATE INDEX "WebsiteBuild_updatedAt_idx" ON "WebsiteBuild"("updatedAt");

-- CreateIndex
CREATE INDEX "WebsiteMessage_buildId_createdAt_idx" ON "WebsiteMessage"("buildId", "createdAt");

-- CreateIndex
CREATE INDEX "WebsiteMessage_status_startedAt_idx" ON "WebsiteMessage"("status", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "WebsiteMessage_id_buildId_key" ON "WebsiteMessage"("id", "buildId");

-- CreateIndex
CREATE INDEX "WebsiteFile_buildId_name_idx" ON "WebsiteFile"("buildId", "name");

-- CreateIndex
CREATE INDEX "WebsiteFile_messageId_buildId_idx" ON "WebsiteFile"("messageId", "buildId");

-- AddForeignKey
ALTER TABLE "WebsiteBuild" ADD CONSTRAINT "WebsiteBuild_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebsiteBuild" ADD CONSTRAINT "WebsiteBuild_clientAccountId_agencyId_fkey" FOREIGN KEY ("clientAccountId", "agencyId") REFERENCES "ClientAccount"("id", "agencyId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebsiteMessage" ADD CONSTRAINT "WebsiteMessage_buildId_fkey" FOREIGN KEY ("buildId") REFERENCES "WebsiteBuild"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebsiteFile" ADD CONSTRAINT "WebsiteFile_buildId_fkey" FOREIGN KEY ("buildId") REFERENCES "WebsiteBuild"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebsiteFile" ADD CONSTRAINT "WebsiteFile_messageId_buildId_fkey" FOREIGN KEY ("messageId", "buildId") REFERENCES "WebsiteMessage"("id", "buildId") ON DELETE CASCADE ON UPDATE CASCADE;
