-- AlterTable
ALTER TABLE "Client" ADD COLUMN     "clientAccountId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Client_clientAccountId_key" ON "Client"("clientAccountId");

-- AddForeignKey
ALTER TABLE "Client" ADD CONSTRAINT "Client_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;
