-- Agency staff users (grey-label platform, Phase 1 Task 4).

-- CreateEnum
CREATE TYPE "AgencyUserRole" AS ENUM ('OWNER', 'STAFF');

-- AlterEnum
ALTER TYPE "Role" ADD VALUE 'AGENCY';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "agencyId" TEXT,
ADD COLUMN     "agencyRole" "AgencyUserRole";

-- CreateIndex
CREATE INDEX "User_agencyId_idx" ON "User"("agencyId");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE SET NULL ON UPDATE CASCADE;
