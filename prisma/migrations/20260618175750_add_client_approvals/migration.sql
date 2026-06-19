-- CreateEnum
CREATE TYPE "ApprovalBoardType" AS ENUM ('DRIVE', 'WEBSITE');

-- CreateEnum
CREATE TYPE "ApprovalItemStatus" AS ENUM ('PENDING', 'APPROVED', 'CHANGES_REQUESTED');

-- CreateEnum
CREATE TYPE "ApprovalItemKind" AS ENUM ('DRIVE_FILE', 'LINK');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "EmailType" ADD VALUE 'APPROVAL_REVIEW_REQUESTED';
ALTER TYPE "EmailType" ADD VALUE 'APPROVAL_CHANGES_REQUESTED';

-- CreateTable
CREATE TABLE "ApprovalBoard" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "ApprovalBoardType" NOT NULL,
    "driveFolderId" TEXT,
    "assigneeId" TEXT,
    "createdById" TEXT NOT NULL,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApprovalBoard_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApprovalItem" (
    "id" TEXT NOT NULL,
    "boardId" TEXT NOT NULL,
    "kind" "ApprovalItemKind" NOT NULL,
    "driveFileId" TEXT,
    "url" TEXT,
    "label" TEXT NOT NULL,
    "status" "ApprovalItemStatus" NOT NULL DEFAULT 'PENDING',
    "reason" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "submittedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApprovalItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ApprovalBoard_projectId_idx" ON "ApprovalBoard"("projectId");

-- CreateIndex
CREATE INDEX "ApprovalItem_boardId_idx" ON "ApprovalItem"("boardId");

-- CreateIndex
CREATE UNIQUE INDEX "ApprovalItem_boardId_driveFileId_key" ON "ApprovalItem"("boardId", "driveFileId");

-- AddForeignKey
ALTER TABLE "ApprovalBoard" ADD CONSTRAINT "ApprovalBoard_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalBoard" ADD CONSTRAINT "ApprovalBoard_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalBoard" ADD CONSTRAINT "ApprovalBoard_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalItem" ADD CONSTRAINT "ApprovalItem_boardId_fkey" FOREIGN KEY ("boardId") REFERENCES "ApprovalBoard"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalItem" ADD CONSTRAINT "ApprovalItem_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
