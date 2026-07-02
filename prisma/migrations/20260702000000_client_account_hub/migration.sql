-- CreateEnum
CREATE TYPE "ClientStatus" AS ENUM ('ACTIVE', 'ARCHIVED');

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "clientAccountId" TEXT;

-- CreateTable
CREATE TABLE "ClientAccount" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "businessName" TEXT NOT NULL,
    "website" TEXT,
    "status" "ClientStatus" NOT NULL DEFAULT 'ACTIVE',
    "contactName" TEXT,
    "contactEmail" TEXT,
    "ccEmails" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "phone" TEXT,
    "address" TEXT,
    "serviceArea" TEXT,
    "preferredChannel" TEXT NOT NULL DEFAULT 'EMAIL',
    "magnetClientId" INTEGER,
    "gaId" TEXT,
    "fbAccountId" TEXT,
    "googleAdsId" TEXT,
    "lsaCustomerId" TEXT,
    "ghlLocationId" TEXT,
    "services" TEXT,
    "clientDrive" TEXT,
    "clientSheet" TEXT,
    "swydoDashboardLink" TEXT,
    "geogrids" TEXT,
    "geogridLinks" TEXT,
    "reviewLink" TEXT,
    "adviceLocalLink" TEXT,

    CONSTRAINT "ClientAccount_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ClientAccount_magnetClientId_key" ON "ClientAccount"("magnetClientId");

-- CreateIndex
CREATE INDEX "ClientAccount_magnetClientId_idx" ON "ClientAccount"("magnetClientId");

-- CreateIndex
CREATE INDEX "ClientAccount_ghlLocationId_idx" ON "ClientAccount"("ghlLocationId");

-- CreateIndex
CREATE UNIQUE INDEX "Project_clientAccountId_key" ON "Project"("clientAccountId");

-- CreateIndex
CREATE INDEX "Project_clientAccountId_idx" ON "Project"("clientAccountId");

-- AddForeignKey
ALTER TABLE "Project" ADD CONSTRAINT "Project_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;
