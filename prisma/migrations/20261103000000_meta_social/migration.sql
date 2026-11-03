-- CreateTable
CREATE TABLE "MetaConnection" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "pageId" TEXT,
    "pageName" TEXT,
    "pagePicture" TEXT,
    "pageTokenEnc" TEXT,
    "igUserId" TEXT,
    "igUsername" TEXT,
    "userTokenEnc" TEXT,
    "connectedById" TEXT,
    "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastError" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MetaConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BlogVideoShare" (
    "id" TEXT NOT NULL,
    "blogVideoId" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "externalId" TEXT,
    "containerId" TEXT,
    "url" TEXT,
    "error" TEXT,
    "claimedAt" TIMESTAMP(3),
    "sharedAt" TIMESTAMP(3),
    "sharedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BlogVideoShare_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MetaConnection_clientAccountId_key" ON "MetaConnection"("clientAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "BlogVideoShare_blogVideoId_channel_key" ON "BlogVideoShare"("blogVideoId", "channel");

-- AddForeignKey
ALTER TABLE "MetaConnection" ADD CONSTRAINT "MetaConnection_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BlogVideoShare" ADD CONSTRAINT "BlogVideoShare_blogVideoId_fkey" FOREIGN KEY ("blogVideoId") REFERENCES "BlogVideo"("id") ON DELETE CASCADE ON UPDATE CASCADE;
