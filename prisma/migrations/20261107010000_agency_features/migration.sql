-- AlterTable
ALTER TABLE "Agency" ADD COLUMN "features" TEXT[] DEFAULT ARRAY[]::TEXT[];
