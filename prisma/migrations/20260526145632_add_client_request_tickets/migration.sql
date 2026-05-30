-- AlterEnum
ALTER TYPE "EmailType" ADD VALUE 'CLIENT_REQUEST_SUBMITTED';

-- AlterTable
ALTER TABLE "Subproject" ADD COLUMN     "isClientRequests" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "requestCategory" TEXT;
