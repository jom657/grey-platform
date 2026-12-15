-- CreateEnum
CREATE TYPE "ClientFileKind" AS ENUM ('RECORDING', 'DOCUMENT', 'IMAGE', 'OTHER');

-- CreateEnum
CREATE TYPE "ClientFileStatus" AS ENUM ('PENDING', 'UPLOADING', 'STORED', 'FAILED');

-- CreateEnum
CREATE TYPE "ClientFileTranscript" AS ENUM ('NONE', 'QUEUED', 'DONE', 'FAILED');

-- CreateTable
CREATE TABLE "TeamAgentKey" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "agencyIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdById" TEXT NOT NULL,
    "lastUsedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeamAgentKey_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TeamToolCall" (
    "id" TEXT NOT NULL,
    "keyId" TEXT NOT NULL,
    "tool" TEXT NOT NULL,
    "agencyId" TEXT,
    "clientAccountId" TEXT,
    "ok" BOOLEAN NOT NULL,
    "ms" INTEGER NOT NULL,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeamToolCall_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClientFile" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "kind" "ClientFileKind" NOT NULL,
    "status" "ClientFileStatus" NOT NULL DEFAULT 'PENDING',
    "driveFileId" TEXT,
    "driveUrl" TEXT,
    "transcriptStatus" "ClientFileTranscript" NOT NULL DEFAULT 'NONE',
    "transcriptDriveFileId" TEXT,
    "transcriptError" TEXT,
    "uploadedByKeyId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientFile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TeamAgentKey_keyHash_key" ON "TeamAgentKey"("keyHash");

-- CreateIndex
CREATE INDEX "TeamToolCall_keyId_createdAt_idx" ON "TeamToolCall"("keyId", "createdAt");

-- CreateIndex
CREATE INDEX "TeamToolCall_createdAt_idx" ON "TeamToolCall"("createdAt");

-- CreateIndex
CREATE INDEX "ClientFile_clientAccountId_createdAt_idx" ON "ClientFile"("clientAccountId", "createdAt");

-- AddForeignKey
ALTER TABLE "ClientFile" ADD CONSTRAINT "ClientFile_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
