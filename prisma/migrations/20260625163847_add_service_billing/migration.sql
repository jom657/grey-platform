-- CreateEnum
CREATE TYPE "BillingStatus" AS ENUM ('PENDING', 'ACTIVE', 'PAID', 'CANCELED');

-- AlterTable
ALTER TABLE "ProjectService" ADD COLUMN     "billingStatus" "BillingStatus" NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN     "lastPaidAt" TIMESTAMP(3),
ADD COLUMN     "requestedByClient" BOOLEAN NOT NULL DEFAULT false;

-- Backfill: existing one-time services were already paid; mark them PAID.
-- Everything else keeps the ACTIVE default (live recurring engagement).
UPDATE "ProjectService" SET "billingStatus" = 'PAID'
WHERE "code" IN ('WEB_DESIGN', 'BRAND_LOGO');
