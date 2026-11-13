-- CreateEnum
CREATE TYPE "AgencyKind" AS ENUM ('HOUSE', 'WHITE_LABEL');

-- CreateTable
CREATE TABLE "Agency" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "AgencyKind" NOT NULL DEFAULT 'WHITE_LABEL',
    "brandName" TEXT NOT NULL,
    "logoUrl" TEXT,
    "reportEmail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Agency_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgencyConnection" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "service" TEXT NOT NULL,
    "secretsEnc" TEXT NOT NULL,
    "label" TEXT,
    "status" TEXT NOT NULL DEFAULT 'CONNECTED',
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgencyConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CallrailLead" (
    "id" TEXT NOT NULL,
    "callId" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "callStartedAt" TIMESTAMP(3) NOT NULL,
    "error" TEXT,
    "whatsappMessageId" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CallrailLead_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Agency_name_key" ON "Agency"("name");

-- CreateIndex
CREATE UNIQUE INDEX "AgencyConnection_agencyId_service_key" ON "AgencyConnection"("agencyId", "service");

-- CreateIndex
CREATE UNIQUE INDEX "CallrailLead_callId_key" ON "CallrailLead"("callId");

-- CreateIndex
CREATE INDEX "CallrailLead_status_callStartedAt_idx" ON "CallrailLead"("status", "callStartedAt");

-- The house agency must exist before ClientAccount can point at it.
INSERT INTO "Agency" ("id", "name", "kind", "brandName", "updatedAt")
VALUES ('agency_magnet', 'Magnet Marketing', 'HOUSE', 'Magnet Marketing', CURRENT_TIMESTAMP);

-- AlterTable
ALTER TABLE "ClientAccount"
    ADD COLUMN "agencyId" TEXT NOT NULL DEFAULT 'agency_magnet',
    ADD COLUMN "callrailAccountId" TEXT,
    ADD COLUMN "callrailCompanyId" TEXT,
    ADD COLUMN "callrailLeadsEnabledAt" TIMESTAMP(3);

-- CreateIndex
CREATE UNIQUE INDEX "ClientAccount_callrailCompanyId_key" ON "ClientAccount"("callrailCompanyId");

-- AddForeignKey
ALTER TABLE "ClientAccount" ADD CONSTRAINT "ClientAccount_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgencyConnection" ADD CONSTRAINT "AgencyConnection_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallrailLead" ADD CONSTRAINT "CallrailLead_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
