-- B4: one neutral Google OAuth client for agencies and clients.
-- AgencyConnection.oauthClientId records which OAuth client a Google grant was
-- made on (null = made before B4, so "reconnect needed"). AgencySignInLink gains
-- clientAccountId for per-client sign-in links (grant stored in ClientConnection).
SET lock_timeout = '5s';

-- AlterTable
ALTER TABLE "AgencyConnection" ADD COLUMN     "oauthClientId" TEXT;

-- AlterTable
ALTER TABLE "AgencySignInLink" ADD COLUMN     "clientAccountId" TEXT;

-- CreateIndex
CREATE INDEX "AgencySignInLink_clientAccountId_service_idx" ON "AgencySignInLink"("clientAccountId", "service");

-- AddForeignKey
ALTER TABLE "AgencySignInLink" ADD CONSTRAINT "AgencySignInLink_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
