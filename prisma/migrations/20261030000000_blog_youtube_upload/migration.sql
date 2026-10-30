-- AlterTable
ALTER TABLE "BlogVideo" ADD COLUMN "youtubeStatus" TEXT,
ADD COLUMN "youtubeVideoId" TEXT,
ADD COLUMN "youtubeUrl" TEXT,
ADD COLUMN "youtubePrivacy" TEXT,
ADD COLUMN "youtubeError" TEXT,
ADD COLUMN "youtubeClaimedAt" TIMESTAMP(3),
ADD COLUMN "youtubeUploadedAt" TIMESTAMP(3),
ADD COLUMN "youtubeUploadedById" TEXT;

-- CreateTable
CREATE TABLE "YoutubeConnection" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "channelTitle" TEXT NOT NULL,
    "channelThumb" TEXT,
    "channelHandle" TEXT,
    "refreshTokenEnc" TEXT NOT NULL,
    "connectedById" TEXT,
    "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastError" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "YoutubeConnection_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "YoutubeConnection_clientAccountId_key" ON "YoutubeConnection"("clientAccountId");

-- AddForeignKey
ALTER TABLE "YoutubeConnection" ADD CONSTRAINT "YoutubeConnection_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
