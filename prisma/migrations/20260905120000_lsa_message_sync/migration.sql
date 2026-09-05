-- AlterTable
ALTER TABLE "LsaLead" ADD COLUMN     "firstAutoReplyAt" TIMESTAMP(3),
ADD COLUMN     "lastSyncedAt" TIMESTAMP(3);

-- CreateIndex
CREATE UNIQUE INDEX "LsaMessage_googleConversationId_key" ON "LsaMessage"("googleConversationId");
