-- CreateEnum
CREATE TYPE "MapGridSource" AS ENUM ('SEO_UTILS', 'PLATFORM');

-- CreateEnum
CREATE TYPE "MapGridRunStatus" AS ENUM ('RUNNING', 'DONE', 'FAILED');

-- AlterTable
ALTER TABLE "MapGridRun" ADD COLUMN     "baseline" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "centerLat" DOUBLE PRECISION,
ADD COLUMN     "centerLng" DOUBLE PRECISION,
ADD COLUMN     "costUsd" DOUBLE PRECISION,
ADD COLUMN     "error" TEXT,
ADD COLUMN     "geometryVersion" INTEGER,
ADD COLUMN     "gridId" TEXT,
ADD COLUMN     "radiusMiles" DOUBLE PRECISION,
ADD COLUMN     "source" "MapGridSource" NOT NULL DEFAULT 'SEO_UTILS',
ADD COLUMN     "startedById" TEXT,
ADD COLUMN     "status" "MapGridRunStatus" NOT NULL DEFAULT 'DONE',
ALTER COLUMN "snapshotId" DROP NOT NULL,
ALTER COLUMN "reportId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "MapGrid" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "businessName" TEXT NOT NULL,
    "address" TEXT,
    "placeId" TEXT,
    "cid" TEXT,
    "centerLat" DOUBLE PRECISION NOT NULL,
    "centerLng" DOUBLE PRECISION NOT NULL,
    "gridSize" INTEGER NOT NULL,
    "radiusMiles" DOUBLE PRECISION NOT NULL,
    "keywords" TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "nextRunAt" TIMESTAMP(3),
    "geometryVersion" INTEGER NOT NULL DEFAULT 1,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MapGrid_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MapGrid_clientAccountId_idx" ON "MapGrid"("clientAccountId");

-- CreateIndex
CREATE INDEX "MapGrid_active_nextRunAt_idx" ON "MapGrid"("active", "nextRunAt");

-- CreateIndex
CREATE INDEX "MapGridRun_gridId_ranAt_idx" ON "MapGridRun"("gridId", "ranAt");

-- AddForeignKey
ALTER TABLE "MapGrid" ADD CONSTRAINT "MapGrid_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MapGridRun" ADD CONSTRAINT "MapGridRun_gridId_fkey" FOREIGN KEY ("gridId") REFERENCES "MapGrid"("id") ON DELETE CASCADE ON UPDATE CASCADE;
