-- AlterTable
ALTER TABLE "ClientAccount" ADD COLUMN     "stripeCustomerId" TEXT;

-- CreateIndex
CREATE INDEX "ClientAccount_stripeCustomerId_idx" ON "ClientAccount"("stripeCustomerId");
