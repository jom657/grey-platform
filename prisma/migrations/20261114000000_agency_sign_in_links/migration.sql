-- Agency Google sign-in links. Additive only: one new table.

-- CreateTable
CREATE TABLE "AgencySignInLink" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "service" TEXT NOT NULL,
    "managerCustomerId" TEXT,
    "tokenHash" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgencySignInLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AgencySignInLink_tokenHash_key" ON "AgencySignInLink"("tokenHash");

-- CreateIndex
CREATE INDEX "AgencySignInLink_agencyId_service_idx" ON "AgencySignInLink"("agencyId", "service");

-- AddForeignKey
ALTER TABLE "AgencySignInLink" ADD CONSTRAINT "AgencySignInLink_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE CASCADE ON UPDATE CASCADE;
