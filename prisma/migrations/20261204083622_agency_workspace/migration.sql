-- AlterTable
ALTER TABLE "Agency" ADD COLUMN     "accentColor" TEXT;

-- AlterTable
ALTER TABLE "ClientAccount" ADD COLUMN     "reportDay" INTEGER;

-- AlterTable
ALTER TABLE "ClientDataSource" ADD COLUMN     "agencyLoginId" TEXT;

-- CreateTable
CREATE TABLE "AgencyGoogleLogin" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "accountEmail" TEXT NOT NULL,
    "scopes" TEXT[],
    "secretsEnc" TEXT NOT NULL,
    "oauthClientId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'CONNECTED',
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgencyGoogleLogin_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClientReportLink" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "ClientReportLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClientReportNote" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClientReportNote_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AgencyGoogleLogin_agencyId_accountEmail_key" ON "AgencyGoogleLogin"("agencyId", "accountEmail");

-- CreateIndex
CREATE UNIQUE INDEX "ClientReportLink_tokenHash_key" ON "ClientReportLink"("tokenHash");

-- CreateIndex
CREATE INDEX "ClientReportLink_clientAccountId_idx" ON "ClientReportLink"("clientAccountId");

-- CreateIndex
CREATE INDEX "ClientReportNote_clientAccountId_month_idx" ON "ClientReportNote"("clientAccountId", "month");

-- AddForeignKey
ALTER TABLE "ClientDataSource" ADD CONSTRAINT "ClientDataSource_agencyLoginId_fkey" FOREIGN KEY ("agencyLoginId") REFERENCES "AgencyGoogleLogin"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgencyGoogleLogin" ADD CONSTRAINT "AgencyGoogleLogin_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientReportLink" ADD CONSTRAINT "ClientReportLink_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientReportNote" ADD CONSTRAINT "ClientReportNote_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
