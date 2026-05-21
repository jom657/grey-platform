-- AlterTable
ALTER TABLE "Client" ADD COLUMN     "ghlLocationId" TEXT;

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "ghlLocationId" TEXT;

-- CreateTable
CREATE TABLE "GhlLocation" (
    "id" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "companyId" TEXT,
    "name" TEXT,
    "accessToken" TEXT NOT NULL,
    "refreshToken" TEXT NOT NULL,
    "tokenExpiresAt" TIMESTAMP(3) NOT NULL,
    "scopes" TEXT NOT NULL,
    "userType" TEXT NOT NULL DEFAULT 'Location',
    "installedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSyncAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GhlLocation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GhlLocation_locationId_key" ON "GhlLocation"("locationId");

-- CreateIndex
CREATE INDEX "GhlLocation_companyId_idx" ON "GhlLocation"("companyId");

-- CreateIndex
CREATE INDEX "Client_ghlLocationId_idx" ON "Client"("ghlLocationId");

-- CreateIndex
CREATE INDEX "Project_ghlLocationId_idx" ON "Project"("ghlLocationId");

-- AddForeignKey
ALTER TABLE "Project" ADD CONSTRAINT "Project_ghlLocationId_fkey" FOREIGN KEY ("ghlLocationId") REFERENCES "GhlLocation"("locationId") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Client" ADD CONSTRAINT "Client_ghlLocationId_fkey" FOREIGN KEY ("ghlLocationId") REFERENCES "GhlLocation"("locationId") ON DELETE SET NULL ON UPDATE CASCADE;
